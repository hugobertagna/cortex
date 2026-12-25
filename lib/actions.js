// Actions the assistant PREPARES for the user: a mail (sent, or saved as a draft), an agenda event
// (created, changed or deleted), mails to tidy (read, archive, trash), a new note. The assistant only proposes:
// nothing leaves, changes, appears or disappears without the user's click on the card (routes /api/actions/*).
// Proposals live in memory, per conversation.
'use strict';
const sendAsked = require('./send-asked');
const { isBankSite, REFUSED } = require('./bank-sites');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const HOUR = 36e5;
const MAX_RECIPIENTS = 10;
const MAX_TIDY = 100;
const MAX_FILES = 10;
const MAX_BODY = 20000; // characters of a mail
const MAX_FILES_BYTES = 20 * 1024 * 1024;
const TIDY_OPS = { read: 'Marquer comme lus', archive: 'Archiver', trash: 'Mettre à la corbeille' };
const RECONNECT = 'Reconnecte ton compte Outlook (Réglages → Mails et agendas → Outlook) pour autoriser l\'envoi des mails et la modification de l\'agenda.';
const RECURRING = 'C\'est un événement récurrent : modifie-le dans ton agenda, pour choisir entre cette fois et toute la série.';
const RESYNC_SERIES = 'Cet événement se répète : relance la synchronisation de cet agenda (Réglages → Mails et agendas), puis réessaie. Cortex ne changera que cette fois.';

const line = (s, max) => String(s || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
const ADDR = /^[^\s@<>"]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
const bareAddress = (s) => { const m = String(s || '').match(/<([^<>]+)>/); return (m ? m[1] : String(s || '')).trim().toLowerCase(); };
const splitAddresses = (s) => String(s || '').split(/[,;]/).map((x) => x.trim()).filter(Boolean);

// "Cabinet <a@b.fr>, c@d.fr" or a list -> ['a@b.fr', 'c@d.fr'], each one checked
function addresses(v, what) {
  const out = [];
  for (const raw of Array.isArray(v) ? v.flatMap(splitAddresses) : splitAddresses(v)) {
    const a = bareAddress(raw);
    if (!ADDR.test(a)) throw new Error(`Adresse du ${what} invalide : « ${line(raw, 80)} ».`);
    if (!out.includes(a)) out.push(a);
  }
  return out;
}
const isoDate = (v, what) => {
  const d = new Date(v);
  if (!v || isNaN(d)) throw new Error(`Date de ${what} illisible : donne-la au format ISO (2026-12-10T14:30:00+01:00).`);
  return d;
};
const ids = (v, max) => [...new Set((Array.isArray(v) ? v : v ? [v] : []).map((x) => line(x, 400)).filter(Boolean))].slice(0, max + 1);

// ---------- a note the assistant prepares: a name that works on every PC, in the folder of notes ----------
const MAX_NOTE = 100000;
// Windows forbids \ / : * ? " < > | and these names; a name never starts with a dot (hidden) nor ends with one
const segment = (s, max) => line(s, max).replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u007f-\u009f]/g, '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').replace(/^[\s.]+|[\s.]+$/g, '')
  .replace(/^(con|prn|aux|nul|com\d|lpt\d)$/i, '$1 (note)');
const noteName = (s) => segment(String(s || '').trim().replace(/\.md$/i, ''), 120);
function noteFolder(v) {
  const parts = String(v || '').replace(/\\/g, '/').split('/').map((x) => segment(x, 80)).filter(Boolean);
  if (parts.length > 6) throw new Error('Dossier trop profond : 6 niveaux au plus.');
  if (/^_brain$/i.test(parts[0] || '')) throw new Error('Ce dossier est réservé à Cortex : choisis-en un autre.');
  if (/^moi$/i.test(parts[0] || '')) throw new Error('Le profil (Moi) se complète par propose_profile_update, pas par une note.');
  // « @… » is how a plugged folder is named in the brain, even one that is not on this PC today
  if (/^@/.test(parts[0] || '')) throw new Error(NOT_MOUNT);
  return parts.join('/');
}
const NOT_MOUNT = 'Une note préparée va dans le dossier de notes, pas dans un dossier branché : donne un dossier du dossier de notes, ou aucun.';
// the folder as it is on the disk: « voyages » is the « Voyages » that exists (else Windows writes into it
// while the brain lists a second id, and its tasks twice); a segment that does not exist stays as given
function realFolder(root, folder) {
  let dir = root;
  const out = [];
  for (const seg of folder.split('/')) {
    let name = seg;
    try {
      // a folder first; a file or a link of that name is found too, to be refused under its own name
      const all = fs.readdirSync(dir, { withFileTypes: true }).sort((x, y) => Number(y.isDirectory()) - Number(x.isDirectory()));
      const hit = all.find((d) => d.name === seg) || all.find((d) => d.name.toLowerCase() === seg.toLowerCase());
      if (hit) name = hit.name;
    } catch { /* a new folder from here on */ }
    out.push(name);
    dir = path.join(dir, name);
  }
  return out.join('/');
}
// a name free in the folder: « Titre », else « Titre (2) »… (a note is never written over another)
function freeNote(vault, folder, title) {
  const base = folder ? `${folder}/${title}` : title;
  for (let i = 1; i < 100; i++) {
    const id = i === 1 ? base : `${base} (${i})`;
    if (!vault.exists(id) && !vault.notes.has(id)) return id;
  }
  throw new Error('Trop de notes portent ce nom : choisis un autre titre.');
}

// the text of a note: never a flashcard's planning (<!--SR:…-->, lib/flashcards.js): only the user's own review writes it
function noteBody(a) {
  const body = String(a.body ?? a.text ?? '').replace(/\r\n?/g, '\n')
    .replace(/^[ \t]*<!--SR:[^>]*-->[ \t]*(?:\n|$)/gm, '').replace(/[ \t]*<!--SR:[^>]*-->/g, '');
  if (!body.trim()) throw new Error('Il manque le texte de la note.');
  if (body.length > MAX_NOTE) throw new Error('Note trop longue : 100 000 caractères au plus.');
  return body;
}
// the times of an event: a whole day (all_day: its dates at local midnight, the last day included), a day whose hour
// is not known (noHour: lib/direct.js asks it), else the two instants
const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const allDayOf = (a) => a.all_day === true || a.allDay === true;
function eventTimes(a) {
  const midnight = (v, what, plus = 0) => {
    const s = String(v).trim();
    const d = DAY_ONLY.test(s) ? new Date(s + 'T00:00:00') : isoDate(v, what);
    if (isNaN(d)) isoDate(null, what);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + plus);
  };
  if (allDayOf(a)) {
    const start = midnight(a.start, 'début');
    // a last day given as a day is included; an instant at midnight is the end itself
    let end = a.end ? midnight(a.end, 'fin', DAY_ONLY.test(String(a.end).trim()) || new Date(a.end).getHours() ? 1 : 0) : midnight(a.start, 'début', 1);
    if (end < start) throw new Error('La fin doit être après le début.');
    if (+end === +start) end = midnight(a.start, 'début', 1);
    return { start, end, allDay: true };
  }
  if (DAY_ONLY.test(String(a.start || '').trim())) { const start = midnight(a.start, 'début'); return { start, end: new Date(start.getTime() + HOUR), noHour: true }; }
  const start = isoDate(a.start, 'début');
  const end = a.end ? isoDate(a.end, 'fin') : new Date(start.getTime() + HOUR);
  if (end <= start) throw new Error('La fin doit être après le début.');
  return { start, end };
}

// the model's input -> a clean action, or an error in French it can fix
function cleanAction(a = {}) {
  const type = a.type === 'mail_draft' ? 'mail' : a.type;
  if (type === 'event') {
    const title = line(a.title, 200);
    if (!title) throw new Error('Il manque le titre de l\'événement.');
    const { start, end, ...day } = eventTimes(a);
    return { type, title, start: start.toISOString(), end: end.toISOString(), ...day, place: line(a.place, 300), notes: String(a.notes || '').slice(0, 2000), calendar: line(a.calendar, 100) };
  }
  if (type === 'event_update' || type === 'event_delete') {
    const event = line(a.event, 400);
    if (!event) throw new Error('Il manque l\'événement visé : donne son identifiant, tel que list_events le renvoie.');
    const out = { type, event };
    if (type === 'event_delete') return out;
    if (a.title !== undefined) { out.title = line(a.title, 200); if (!out.title) throw new Error('Le titre ne peut pas être vide.'); }
    if (a.start !== undefined && (allDayOf(a) || DAY_ONLY.test(String(a.start).trim()))) { // a day alone: that day, at the hour it has (resolveAction)
      const t = eventTimes(a);
      Object.assign(out, { start: t.start.toISOString() }, t.allDay ? { end: t.end.toISOString(), allDay: true } : { noHour: true });
    } else if (a.start !== undefined) out.start = isoDate(a.start, 'début').toISOString();
    if (a.end !== undefined && !out.allDay) out.end = isoDate(a.end, 'fin').toISOString();
    if (out.start && out.end && out.end <= out.start) throw new Error('La fin doit être après le début.');
    if (a.place !== undefined) out.place = line(a.place, 300);
    if (a.notes !== undefined) out.notes = String(a.notes || '').slice(0, 2000);
    if (Object.keys(out).length === 2) throw new Error('Rien à modifier : donne au moins un champ (title, start, end, place, notes).');
    return out;
  }
  if (type === 'mail') {
    const replyTo = line(a.reply_to ?? a.replyTo, 400);
    const to = addresses(a.to, 'destinataire');
    const cc = addresses(a.cc, 'destinataire en copie').filter((x) => !to.includes(x));
    if (!to.length && !replyTo) throw new Error('Adresse du destinataire invalide.');
    if (to.length + cc.length > MAX_RECIPIENTS) throw new Error(`Pas plus de ${MAX_RECIPIENTS} destinataires par mail.`);
    const subject = line(a.subject, 200);
    const body = String(a.body || '').slice(0, MAX_BODY);
    if (!body.trim() || (!subject && !replyTo)) throw new Error('Il faut un objet et un texte.');
    const attachments = ids(a.attachments, MAX_FILES);
    if (attachments.length > MAX_FILES) throw new Error(`Pas plus de ${MAX_FILES} pièces jointes par mail.`);
    return { type, to: to.join(', '), cc: cc.join(', '), subject, body, account: line(a.account, 200), replyTo, replyAll: (a.reply_all ?? a.replyAll) === true, attachments };
  }
  if (type === 'mail_tidy') {
    if (!TIDY_OPS[a.op]) throw new Error('Opération inconnue : « read » (marquer comme lus), « archive » ou « trash » (corbeille).');
    const mails = ids(a.mails, MAX_TIDY);
    if (!mails.length) throw new Error('Il manque les mails visés : donne leurs identifiants, tels que la recherche les renvoie.');
    if (mails.length > MAX_TIDY) throw new Error(`Pas plus de ${MAX_TIDY} mails à la fois.`);
    return { type, op: a.op, mails };
  }
  if (type === 'note') {
    const title = noteName(a.title);
    if (!title) throw new Error('Il manque le titre de la note.');
    return { type, title, body: noteBody(a), folder: noteFolder(a.folder) };
  }
  if (type === 'note_add') { // a text added at the end of a note that exists
    const note = line(a.note, 400).replace(/\.md$/i, '');
    if (!note) throw new Error('Il manque la note à compléter (note : son nom ou son identifiant).');
    return { type, note, body: noteBody(a) };
  }
  // the assistant's add_task in doubt (lib/direct-run.js): a card, added by the user's click
  if (type === 'task') {
    const text = line(a.text, 500);
    if (!text) throw new Error('Il manque le texte de la tâche.');
    return { type, text, title: text, due: a.due || null, kind: a.kind === 'devoir' ? 'devoir' : 'task', subject: a.subject || null, project: a.project || null, important: a.important === true };
  }
  // mode serveur, l'assistant dans le Chrome du serveur : une réservation à valider avant qu'il la fasse, ou un site
  // qui demande une connexion (l'utilisateur la fait lui-même, l'assistant ne tape jamais de mot de passe)
  if (type === 'web_booking') {
    const site = line(a.site, 120);
    if (!site) throw new Error('Il manque le site ou le lieu de la réservation (site).');
    const what = line(a.what, 200);
    if (!what) throw new Error('Il manque quoi réserver : la prestation, la table… (what).');
    if (!a.when) throw new Error('Il manque la date et l\'heure de la réservation (when).');
    return { type, site, what, when: isoDate(a.when, 'réservation').toISOString(), details: String(a.details || '').slice(0, 1000), url: webUrl(a.url) };
  }
  // the same booking, called off: fee and details are what the site warns of before it (lib/bookings.js)
  if (type === 'web_cancel') {
    const { site, what, when, url } = cleanAction({ ...a, type: 'web_booking', what: a.what || 'le rendez-vous' });
    const fee = a.fee === undefined || a.fee === null || a.fee === '' ? 0 : Math.round(parseFloat(String(a.fee).replace(',', '.')) * 100) / 100;
    if (!(fee >= 0)) throw new Error('Frais d\'annulation invalides : un montant en euros (fee).');
    return { type, site, what, when, details: String(a.details || '').slice(0, 1000), url, fee };
  }
  if (type === 'web_done' && !['booked', 'cancelled', 'failed'].includes(a.outcome)) throw new Error('Réponse du site manquante : outcome « booked » ou « cancelled » (il a confirmé), ou « failed ».');
  if (type === 'web_done') return { type, outcome: a.outcome, when: a.when ? isoDate(a.when, 'réservation').toISOString() : '', reason: line(a.reason, 200) };
  if (type === 'site_login') {
    const site = line(a.site, 120);
    if (!site) throw new Error('Il manque le nom du site (site).');
    const url = webUrl(a.url);
    if (isBankSite(url)) throw new Error(REFUSED); // never the site of a bank, even for the user to sign in to
    return { type, site, url, reason: line(a.reason, 300), ...(['code', 'look'].includes(a.need) ? { need: a.need } : {}) };
  }
  throw new Error('Type d\'action inconnu : « mail », « mail_tidy », « event », « event_update », « event_delete », « note », « note_add », « web_booking » ou « site_login ».');
}
// une adresse de page : https seulement (jamais javascript:, data:…), ou rien
function webUrl(u) {
  if (!u) return '';
  let x;
  try { x = new URL(String(u)); } catch { x = null; }
  if (!x || x.protocol !== 'https:') throw new Error('Adresse de la page invalide : une adresse https://.');
  return x.href.slice(0, 500);
}
// valider une carte du web reprend la conversation : le message envoyé à l'assistant à la place de l'utilisateur
function resumeText(a) {
  if (a.type === 'web_booking' || a.type === 'web_cancel') {
    const at = new Date(a.when).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
    if (a.type === 'web_cancel') return `L'utilisateur a validé l'annulation : ${a.what} chez ${a.site}, le ${at}${a.fee ? `, avec ${a.fee} € de frais, pas plus` : ''}. Fais-la maintenant sur le site sans rien lui redemander, puis appelle prepare_action type "web_done".`;
    return `L'utilisateur a validé la réservation : ${a.what} chez ${a.site}, le ${at}. Fais-la maintenant. Dès que le site a confirmé, ou si c'est impossible, appelle prepare_action type "web_done" (outcome "booked" ou "failed") : Cortex l'ajoute lui-même à son agenda et le lui dit. Puis dis-moi seulement ce que le site ajoute d'utile.`;
  }
  if (a.type === 'site_login') return `${a.need === 'code' ? `J'ai tapé le code pour ${a.site}` : a.need === 'look' ? `J'ai fait ce qu'il fallait à l'écran pour ${a.site}` : `Je me suis connecté à ${a.site}`}. Reprends là où tu t'étais arrêté.`;
  return '';
}

// ---------- what the server knows and the model does not ----------
const canWriteMail = (x) => x.type === 'gmail' || (x.type === 'outlook' && x.write);
const canWriteCalendar = (x) => x.type === 'local' || x.type === 'caldav' || x.type === 'gcal' || (x.type === 'outlook' && x.write);

const { PC_ONLY, size: fileSize } = require('../public/mail-forward');
const NO_FILE_PC = 'Les pièces jointes ne passent pas par l\'Outlook du PC : envoie ce mail depuis Outlook.';

// has the user already written to this address: is it in To or Cc of a mail they sent (from one of their own
// boxes, own: their addresses, or kept under « Envoyés »)? A mail received proves nothing: anyone can write to them,
// and put any address in Cc. A recipient never written to is flagged, and sending asks for one more click.
const SENT_LABEL = /^(envoyés|sent|sent items|éléments envoyés)$/i;
function knownAddress(vault, address, own = new Set()) {
  const a = bareAddress(address);
  for (const it of vault.items.values()) {
    if (it.kind !== 'mail' || !it.mail) continue;
    const mine = own.has(String(it.mail.fromAddress || '').toLowerCase()) || (it.mail.labels || []).some((l) => SENT_LABEL.test(l));
    if (mine && (it.mail.addresses || []).includes(a)) return true;
  }
  return false;
}

// why an event of the agenda cannot be changed from Cortex (null: it can). it: a vault item of kind
// event; acct: its account, as accounts.list() gives it. Shared by the cards and the home page.
function eventBlocked(it, acct) {
  return !acct ? 'Le compte de cet agenda n\'est plus branché.'
    : acct.type === 'ics' ? 'Cet agenda est branché par un lien iCal, en lecture seule : modifie l\'événement dans ton agenda.'
      : acct.type === 'outlook' && !acct.write ? RECONNECT
        : acct.type === 'gcal' && (acct.calendars || []).some((c) => c.name === it.event.calendar && !c.write) ? 'Cet agenda Google est en lecture seule pour toi (agenda partagé ou abonnement) : seul son propriétaire peut le modifier.'
          // one time of a series: Google names it by its own id, Outlook and iCloud need what the last sync kept
          : it.event.recurring && acct.type !== 'gcal' && !(acct.type === 'outlook' ? it.event.ref : it.event.recurrenceId) ? RESYNC_SERIES
            : !it.event.uid ? 'Relance la synchronisation de cet agenda, puis redemande.' : null;
}

/**
 * Complete a clean action with the account it goes through, the mail it answers, the files it
 * carries and the event it touches. Throws (in French) what the model can fix; what only the user
 * can fix (a read-only agenda, an Outlook account to reconnect) becomes `blocked`, shown on the card.
 * ctx: { vault, accounts: accounts.list(), cloudOnly: async (note) => bool }
 */
async function resolveAction(a, { vault, accounts, favorite = null, cloudOnly = async () => false }) {
  if (/^(?:web_|site_)/.test(a.type)) return a; // rien à compléter : la carte dit tout
  if (a.type === 'mail') {
    // the Outlook of a PC (lib/pcmail.js) answers its own mails; a new mail does not start from it
    const mailboxes = accounts.filter((x) => ['gmail', 'outlook', 'outlookpc'].includes(x.type));
    const boxes = mailboxes.filter((x) => x.type !== 'outlookpc');
    const own = new Set(mailboxes.map((x) => String(x.user || '').toLowerCase()));
    let orig = null;
    if (a.replyTo) {
      orig = vault.items.get(a.replyTo);
      if (!orig || orig.kind !== 'mail') throw new Error('Mail d\'origine introuvable : donne l\'identifiant exact du mail auquel répondre (search_notes avec type:mail).');
      const first = String(orig.mail.fromAddress || '').toLowerCase();
      if (!a.to) {
        const all = [first, ...(a.replyAll ? orig.mail.addresses || [] : [])].filter((x) => x && !own.has(x) && ADDR.test(x));
        a.everyone = new Set(all).size;
        a.to = [...new Set(all)].slice(0, MAX_RECIPIENTS).join(', ');
        if (!a.to) throw new Error('Ce mail vient de l\'utilisateur lui-même : précise le destinataire (to).');
      }
      if (a.forward && !a.subject) a.subject = line(/^\s*(?:tr|fwd?)\s*:/i.test(orig.mail.subject) ? orig.mail.subject : `Tr: ${orig.mail.subject}`, 200);
      if (!a.subject) a.subject = line(/^\s*re\s*:/i.test(orig.mail.subject) ? orig.mail.subject : `Re: ${orig.mail.subject}`, 200);
      a.reply = { id: orig.id, from: orig.mail.from, subject: orig.mail.subject, date: orig.mail.date };
    }
    // an answer leaves from the mailbox that received the mail, never from another one
    const acct = orig ? mailboxes.find((x) => x.id === orig.source) || null : boxes.find((x) => x.user && x.user.toLowerCase() === a.account.toLowerCase()) || boxes[0] || null;
    a.accountId = acct ? acct.id : null;
    a.from = acct ? acct.user || acct.label : '';
    const pc = acct?.type === 'outlookpc';
    a.canSend = Boolean(acct && (pc ? acct.reply : canWriteMail(acct)));
    a.blocked = !acct ? (orig ? 'La boîte de ce mail n\'est plus branchée : copie le texte.' : 'Aucune boîte mail branchée : copie le texte.')
      : a.canSend ? null : pc ? 'Cortex ne peut pas répondre depuis cette boîte ici : réponds depuis Outlook.' : RECONNECT;
    if (pc && a.attachments.length) throw new Error(NO_FILE_PC);
    a.files = [];
    let total = 0;
    for (const id of a.attachments) {
      const n = vault.notes.get(id);
      const file = n ? vault.realPath(id) : null;
      let st = null;
      try { st = file ? fs.statSync(file) : null; } catch { /* gone */ }
      if (!st || !st.isFile()) throw new Error(`Pièce jointe introuvable : « ${id} ». Donne l'identifiant exact d'un fichier du vault.`);
      if (await cloudOnly({ ...n, file })) throw new Error(`« ${path.basename(file)} » est en ligne uniquement (pas sur ce PC) : l'utilisateur doit l'ouvrir une fois avant de le joindre.`);
      total += st.size;
      a.files.push({ id, name: path.basename(file), size: st.size });
    }
    // a forwarded mail: those of its attachments the user left ticked, by their names only (deliver reads them)
    if (a.forward) {
      if (pc) throw new Error(PC_ONLY);
      a.mailFiles = forwardedParts(orig, a.forward, acct);
      total += a.mailFiles.reduce((s, f) => s + f.size, 0);
    }
    if (total > MAX_FILES_BYTES) throw new Error(`Pièces jointes trop lourdes : ${fileSize(total)}, et 20 Mo au plus par mail.${a.mailFiles?.length ? ' Décoches-en.' : ''}`);
    // answering the one who wrote, without a file, needs no more click; with a file, only to an address already written to
    const answered = orig && !a.files.length && !a.mailFiles?.length ? String(orig.mail.fromAddress || '').toLowerCase() : null;
    a.unknown = [...splitAddresses(a.to), ...splitAddresses(a.cc)].filter((x) => !own.has(x) && bareAddress(x) !== answered && !knownAddress(vault, x, own));
    return a;
  }
  if (a.type === 'mail_tidy') {
    a.items = [];
    for (const id of a.mails) {
      const it = vault.items.get(id);
      if (it && it.kind === 'mail') a.items.push({ id, from: it.mail.from, subject: it.mail.subject, date: it.mail.date, accountId: it.source });
    }
    if (!a.items.length) throw new Error('Aucun de ces mails n\'a été trouvé : donne leurs identifiants exacts (search_notes avec type:mail).');
    a.missing = a.mails.length - a.items.length;
    const used = accounts.filter((x) => a.items.some((it) => it.accountId === x.id));
    a.blocked = used.some((x) => !canWriteMail(x)) ? RECONNECT : null;
    return a;
  }
  if (a.type === 'note') {
    // in the folder of notes only: a plugged folder (a school OneDrive…) is the user's to fill
    // (those away from this PC too: written here, the note would sit where the other PC sees the plugged folder)
    const head = a.folder.split('/')[0].toLowerCase();
    const plugged = [...(vault.mounts || []), ...(vault.away || [])].map((m) => String(m.name).replace(/[\\/]/g, '-').toLowerCase());
    if (a.folder && plugged.includes(head)) throw new Error(NOT_MOUNT);
    if (a.folder) a.folder = realFolder(vault.root, a.folder);
    // each part a real folder of the notes, or not there yet: a file of that name, or a link / junction that
    // leads out of the folder of notes (which the brain does not read), is refused
    a.newFolder = false;
    a.newDirs = []; // the folders this note creates, removed when it is undone (lib/direct-run.js)
    let dir = vault.root;
    for (const seg of a.folder ? a.folder.split('/') : []) {
      dir = path.join(dir, seg);
      let st;
      try { st = fs.lstatSync(dir); } catch { a.newFolder = true; a.newDirs = a.folder.split('/').map((x, i, all) => all.slice(0, i + 1).join('/')).filter((x) => !fs.existsSync(path.join(vault.root, x))); break; }
      if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`« ${seg} » est un fichier ou un raccourci du dossier de notes, pas un dossier : choisis un autre dossier.`);
    }
    a.target = freeNote(vault, a.folder, a.title);
    a.renamed = a.target !== (a.folder ? `${a.folder}/${a.title}` : a.title);
    return a;
  }
  if (a.type === 'note_add') {
    const n = ownNote(vault, a.note);
    if (!n) throw new Error(`Note introuvable dans le dossier de notes : « ${line(a.note, 80)} ». Donne son nom exact (search_notes), ou crée-la (type « note »).`);
    // read from the disk before the text is added: never a note that is online only (that would download it)
    if (await cloudOnly({ ...n, file: vault.safePath(n.id) })) throw new Error(`La note « ${n.title} » est en ligne uniquement (pas sur ce PC) : l'utilisateur doit l'ouvrir une fois avant.`);
    a.note = n.id; a.title = n.title;
    return a;
  }
  if (a.type === 'task') return a;
  if (a.type === 'event') return eventCard(a, accounts, favorite);
  // event_update, event_delete
  const it = vault.items.get(a.event);
  if (!it || it.kind !== 'event') throw new Error('Événement introuvable : donne son identifiant exact, tel que list_events le renvoie.');
  const acct = accounts.find((x) => x.id === it.source);
  a.current = { title: it.event.summary, start: it.event.start, end: it.event.end, place: it.event.location, calendar: it.event.calendar, allDay: it.event.allDay };
  a.accountId = acct ? acct.id : null;
  a.uid = it.event.uid || null;
  if (it.event.recurring) { // this time only: the rest of the series stays as it is
    a.current.recurring = true;
    a.ref = it.event.ref || null;
    a.recurrenceId = it.event.recurrenceId || null;
  }
  a.blocked = eventBlocked(it, acct);
  if (a.noHour) { // « à mardi »: that day, at the hour it already has (a whole day stays one)
    const d = new Date(a.start); const was = new Date(it.event.start);
    if (it.event.allDay) a.allDay = true; else { d.setHours(was.getHours(), was.getMinutes(), 0, 0); a.start = d.toISOString(); }
    delete a.noHour;
  }
  // a new start alone moves the event: it keeps its length (one hour when it lasted the whole day)
  if (a.start && !a.end && it.event.end) a.end = new Date(new Date(a.start).getTime() + (it.event.allDay && !a.allDay ? HOUR : new Date(it.event.end) - new Date(it.event.start))).toISOString();
  if (a.start && it.event.allDay && !a.allDay) a.allDay = false; // written as an hour, no longer as a date
  if (a.end && !a.start && new Date(a.end) <= new Date(it.event.start)) throw new Error('La fin doit être après le début.');
  return a;
}

// a note the assistant may complete: the user's own Markdown, in the folder of notes, already read; by its id or its name
function ownNote(vault, ref) {
  const want = String(ref || '').trim();
  const ok = (n) => n && (!n.kind || n.kind === 'note') && !/^(?:@|_|\.|Moi(?:\/|$)|Hubs\/|Thèmes\/)/i.test(n.id) && !n.file && !['cloud', 'pending'].includes(n.textStatus) && !/^generated: cortex-auto/m.test(String(n.content).slice(0, 400));
  const hit = vault.notes.get(want);
  if (hit) return ok(hit) ? hit : null;
  const named = [...vault.notes.values()].filter((n) => ok(n) && n.title.toLowerCase() === want.toLowerCase());
  return named.length === 1 ? named[0] : null;
}
// the note with the text at its end: a line of a list joins the list, anything else is its own paragraph
function appended(old, body) {
  const nl = old.includes('\r\n') ? '\r\n' : '\n';
  const head = old.replace(/\s+$/, '');
  const text = body.replace(/^\s*\n/, '').trimEnd().replace(/\n/g, nl);
  const item = /^\s*(?:[-*+]|\d+[.)])\s/;
  return `${head ? head + (item.test(head.split(/\r?\n/).pop()) && item.test(text) ? nl : nl + nl) : ''}${text}${nl}`;
}
// the calendars a card offers: the one asked for or chosen in the settings first, each under its own name
function eventCard(a, accounts, favorite) {
  a.google = googleLink(a);
  const all = writableCalendars(accounts);
  const want = String(a.calendar || '').trim().toLowerCase();
  const named = (c) => want && [c.label, c.calendar, c.of].some((x) => String(x || '').toLowerCase() === want);
  const main = all.find(named) || pickCalendar(all, favorite) || all[0];
  a.targets = all.sort((x, y) => Number(y === main) - Number(x === main)).map((c) => ({ id: c.account, calendarId: c.id, calendar: c.calendar, label: calendarName(c, all) }));
  return a;
}

// the text written for a note card: a title line first, as a note made in Cortex has, unless the text has one;
// a front matter (--- … ---) stays first, or it would no longer be read as one
function noteContent(a) {
  const body = a.body.replace(/^\s*\n/, '');
  const m = /^---\n[\s\S]*?\n---[ \t]*(?:\n|$)/.exec(body);
  const fm = m ? m[0].replace(/\n?$/, '\n') : '';
  const rest = (m ? body.slice(m[0].length) : body).replace(/^\s*\n/, '');
  if (/^#\s/.test(rest)) return fm + (rest.endsWith('\n') ? rest : rest + '\n');
  return `${fm}# ${a.title}\n\n${rest.trimEnd()}\n`;
}

// the mail as lib/outbox.js and lib/microsoft.js take it: lists, the answered mail's text, real paths
function outgoing(a, vault) {
  const orig = a.replyTo ? vault.items.get(a.replyTo) : null;
  return {
    to: splitAddresses(a.to), cc: splitAddresses(a.cc), subject: a.subject, body: a.body, replyAll: a.replyAll,
    reply: orig ? { messageId: orig.mail.messageId || null, from: orig.mail.from, date: orig.mail.date, text: orig.content.split('\n\n').slice(1).join('\n\n') } : null,
    files: (a.files || []).map((f) => ({ name: f.name, size: f.size, path: vault.realPath(f.id) })),
  };
}

// the attachments of the mail `orig` that a forward takes: wanted is [{ n, name }], each one still that file of the mail
function forwardedParts(orig, wanted, acct) {
  const out = new Map();
  for (const w of wanted) {
    const n = Number(w?.n);
    const att = Number.isInteger(n) ? orig.mail.att[n] : null;
    if (!att || att.name !== w.name) throw new Error('Les pièces jointes de ce mail ont changé : ferme le transfert, puis rouvre-le.');
    const most = require('./microsoft').MAX_ATTACH;
    if (acct?.type === 'outlook' && att.size > most * 1.05) throw Object.assign(new Error(`« ${att.name} » fait ${fileSize(att.size)}, et Cortex joint 3 Mo au plus par fichier à un mail Outlook. Décoche cette pièce, ou transfère le mail depuis Outlook.`), { piece: n });
    out.set(n, { n, name: att.name, type: att.type, size: att.size });
  }
  return [...out.values()];
}

/**
 * A mail as it can leave: cleaned, completed, and refused here when its mailbox cannot send it.
 * forward: [{ n, name }], the attachments kept of the mail being forwarded (the user's own forward only: a card of the
 * assistant never has it); null: an answer, which joins nothing of the mail.
 */
async function resolveMail(input, ctx, { forward = null } = {}) {
  const c = await resolveAction({ ...cleanAction(input), ...(forward ? { forward } : {}) }, ctx);
  if (c.blocked) throw new Error(c.blocked);
  if (c.everyone > MAX_RECIPIENTS) throw new Error(`Ce mail a ${c.everyone} destinataires, et Cortex écrit à ${MAX_RECIPIENTS} au plus : choisis à qui répondre.`);
  return c;
}
/**
 * The one way a mail leaves Cortex, for the assistant's card and the user's own reply: c (resolveMail) sent, or left
 * in the drafts. known: the user has checked the addresses they never wrote to; else 409 with them, nothing sent.
 */
async function deliver(c, { vault, accounts, actions, sending, known = false, chatId = '' }) {
  if (sending && c.unknown.length && !known) throw Object.assign(new Error(`Tu n'as jamais écrit à ${c.unknown.join(', ')}. Vérifie l'adresse, puis confirme l'envoi.`), { status: 409, unknown: c.unknown });
  const msg = outgoing(c, vault);
  // the attachments of a forwarded mail, fetched now: one that cannot be read, or too much in all, and nothing leaves
  if (c.mailFiles?.length) msg.files.push(...await accounts.forwardFiles(c.replyTo, c.mailFiles, { max: MAX_FILES_BYTES - msg.files.reduce((s, f) => s + f.size, 0) }));
  if (sending && !actions.allowSend()) throw new Error('Beaucoup de mails envoyés en une heure : par prudence, envoie les suivants depuis ta boîte mail ou réessaie plus tard.');
  const r = await accounts.mail(c.accountId, msg, { send: sending });
  if (sending) actions.did(chatId, { type: 'mail', to: c.to, subject: c.subject, replyTo: c.replyTo || '', forward: Boolean(c.forward) });
  return r;
}

// ---------- agenda ----------
const icsDate = (iso) => iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const icsDay = (iso) => { const d = new Date(iso); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`; }; // a whole day: its date
const icsText = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

function icsFor(ev, uid = `${ev.id || crypto.randomBytes(8).toString('hex')}@cortex`) {
  const rows = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Cortex//Actions//FR', 'BEGIN:VEVENT',
    `UID:${uid}`, `DTSTAMP:${icsDate(new Date().toISOString())}`,
    ...(ev.allDay ? [`DTSTART;VALUE=DATE:${icsDay(ev.start)}`, `DTEND;VALUE=DATE:${icsDay(ev.end)}`] : [`DTSTART:${icsDate(ev.start)}`, `DTEND:${icsDate(ev.end)}`]), `SUMMARY:${icsText(ev.title)}`,
    ...(ev.place ? [`LOCATION:${icsText(ev.place)}`] : []), ...(ev.notes ? [`DESCRIPTION:${icsText(ev.notes)}`] : []),
    'END:VEVENT', 'END:VCALENDAR',
  ];
  return rows.join('\r\n') + '\r\n';
}

function googleLink(ev) {
  const u = new URL('https://calendar.google.com/calendar/render');
  u.searchParams.set('action', 'TEMPLATE');
  u.searchParams.set('text', ev.title);
  u.searchParams.set('dates', ev.allDay ? `${icsDay(ev.start)}/${icsDay(ev.end)}` : `${icsDate(ev.start)}/${icsDate(ev.end)}`);
  if (ev.place) u.searchParams.set('location', ev.place);
  if (ev.notes) u.searchParams.set('details', ev.notes);
  return u.toString();
}

// ---------- l'envoi direct d'un mail ----------
// L'utilisateur demande lui-même, dans sa question, que le mail parte (« envoie-le », « envoie un mail à Paul ») :
// Cortex l'envoie seul après LIMITS.autoSend, le temps d'annuler sur la carte, qu'il a vue (lib/send-seen.js). Seuls ses mots comptent, et seulement un
// ordre d'envoyer (lib/send-asked.js), vers celui qu'il nomme et à qui il a déjà écrit.
// autoSendVoice : à la voix, le temps de dire « attends » après avoir entendu à qui il part
// letter : le temps de dire une lettre, ajouté pour ce qui est dit avant ; seen : ni vu ni dit d'ici là, il ne part plus seul
const LIMITS = { autoSend: 8000, autoSendVoice: 25e3, letter: 70, seen: 120e3 };
/** Those the user has already written to: [{ address, name }], the name as their own mails give it. */
function writtenTo(vault, accounts) {
  const own = new Set(accounts.map((x) => String(x.user || '').toLowerCase()).filter(Boolean));
  const mails = [...vault.items.values()].filter((it) => it.kind === 'mail' && it.mail);
  const people = new Map();
  for (const { mail } of mails) {
    if (!own.has(mail.fromAddress) && !(mail.labels || []).some((l) => SENT_LABEL.test(l))) continue;
    for (const x of mail.addresses || []) if (!own.has(x) && !people.has(x)) people.set(x, { address: x, name: '' });
  }
  for (const { mail } of mails) {
    const p = people.get(mail.fromAddress);
    if (p && !p.name) p.name = String(mail.from || '').replace(/<[^>]*>/g, '').replace(/"/g, '').trim();
  }
  return [...people.values()];
}

// ---------- proposals ----------
class Actions {
  constructor() {
    this.byId = new Map(); this.sent = []; this.asked = new Map(); this.done = [];
    this.stale = null; // (card, { done, cards }) -> why nothing waits for it any more (lib/stale.js, set by server.js)
  }
  // la question en cours dans une conversation (lib/routes/ai.js). said : il l'a tapée ou dite, la page ne l'a pas
  // écrite ; open : ce qui est ouvert à côté ; voice : il écoute, il ne regarde pas
  noteAsked(chatId, text, { said = false, open = null, voice = false } = {}) { this.asked.set(String(chatId || ''), { text: String(text || ''), said: said === true, open, voice, at: Date.now() }); }
  /** What the user himself asks in this conversation, 10 minutes at most: { text, open, at, mails }, else null. */
  request(chatId, now = Date.now()) {
    const a = this.asked.get(String(chatId || ''));
    return a && a.said && now - a.at < 10 * 60e3 ? a : null;
  }
  /** May this mail leave by itself? -> { name } or null. One message sends one mail: a second, different one stops both. */
  leaves(chatId, a, { vault, accounts }) {
    const q = this.request(chatId);
    if (!q || a.type !== 'mail') return null;
    const mails = this.list(chatId).filter((x) => x.type === 'mail');
    const go = sendAsked.leaves(a, { text: q.text, open: q.open, people: writtenTo(vault, accounts), shown: mails.filter((x) => x.turn !== q.at) });
    if (!go) return null;
    const key = JSON.stringify([a.to, a.cc, a.subject]);
    const left = this.done.some((d) => d.type === 'mail' && d.chatId === String(chatId) && d.turn === q.at) || mails.some((x) => x.busy && x.turn === q.at);
    if (left || (q.mail && q.mail !== key)) { for (const x of mails) if (!x.busy) x.autoAt = null; return null; }
    q.mail = key;
    return { ...go, voice: q.voice };
  }
  /** « non attends » while a mail counts down: it stays on its card. -> was there one? */
  hold(chatId, text) {
    const going = this._of(chatId).filter((a) => a.autoAt && !a.busy);
    if (!going.length || !sendAsked.halts(text)) return false;
    for (const a of going) a.autoAt = null;
    return true;
  }
  // the user's message in progress: when it came, and whether it asks for one more (« ajoute aussi… »)
  _turn(chatId) {
    const q = this.asked.get(String(chatId || ''));
    return { turn: q?.at || 0, more: Boolean(q && /(?<![\p{L}])(?:aussi|encore|autre|deuxi[èe]me|second|[ée]galement|en plus)(?![\p{L}])/iu.test(q.text)) };
  }
  // done, whatever the way (a card, the assistant, the Mails screen): what the cards still shown are compared with
  did(chatId, action) {
    this.done.push({ ...action, chatId: String(chatId || ''), at: Date.now(), ...this._turn(chatId) });
    this.done = this.done.slice(-200);
  }
  _gone(a) { return Boolean(this.stale && !a.autoAt && !a.busy && this.stale(a, { done: this.done, cards: [...this.byId.values()] })); }
  propose(chatId, action) {
    const a = { ...action, id: crypto.randomBytes(6).toString('hex'), chatId: String(chatId || ''), at: Date.now(), ...this._turn(chatId) };
    a.rev = require('./assent').mark(a); // as it is shown: a yes said aloud is worth nothing on a card that changed since (lib/assent-run.js)
    if (a.type === 'site_login') for (const old of this._of(a.chatId)) if (old.type === 'site_login') this.byId.delete(old.id); // one button at a time
    if (this._gone(a)) a.anyway = true; // asked for just now: shown in its conversation all the same
    this.byId.set(a.id, a);
    const mine = this._of(a.chatId);
    for (const old of mine.slice(10)) this.byId.delete(old.id); // the 10 newest per conversation
    return a;
  }
  // the newest first, by the order they were made in (a Map keeps it): two cards can be of the same millisecond
  _of(chatId) { return [...this.byId.values()].filter((a) => a.chatId === String(chatId || '')).reverse(); }
  // a card nothing waits for is hidden, never erased: an agenda read again may bring it back. Asked for all the same (anyway):
  // shown until his next message
  list(chatId) { const { turn } = this._turn(chatId); return this._of(chatId).filter((a) => (a.anyway && a.turn === turn) || !this._gone(a)); }
  all() { return [...this.byId.values()].filter((a) => !this._gone(a)); }
  get(id) { return this.byId.get(String(id || '')) || null; }
  dismiss(id) { this.byId.delete(String(id || '')); }
  // a brake on sending: a runaway (or tricked) assistant cannot make the user click through a flood
  allowSend(now = Date.now(), max = 30) {
    this.sent = this.sent.filter((t) => now - t < HOUR);
    if (this.sent.length >= max) return false;
    this.sent.push(now);
    return true;
  }
}

// the calendars a new event may go to: one per calendar of the user's own when the account lists them
// (Google), else one for the account. accounts: accounts.list().
// where Cortex adds an appointment found in a mail: the favorite while it can still be written, else the only
// calendar there is, else none (a card then asks to choose). writable: writableCalendars(...)
function pickCalendar(writable, favorite) {
  if (favorite) {
    const fav = writable.find((c) => c.account === favorite.account && (favorite.id ? c.id === favorite.id : c.calendar === (favorite.calendar || '')))
      // chosen before the account's calendars were listed (iCloud): its first one
      || (!favorite.id && !favorite.calendar && writable.find((c) => c.account === favorite.account));
    if (fav) return fav;
  }
  // nothing chosen: the only account's first calendar (iCloud lists several), never a guess between two accounts
  return writable.length && writable.every((c) => c.account === writable[0].account) ? writable[0] : null;
}

// Cortex's own agenda (accounts.agendas()) only when there is no other: a real one takes its place, even one in trouble
function writableCalendars(accounts) {
  const all = accounts.filter(canWriteCalendar);
  const real = all.filter((a) => a.type !== 'local');
  return (real.length ? real : all).flatMap((a) => {
    const own = (a.calendars || []).filter((c) => c.write);
    return own.length ? own.map((c) => ({ account: a.id, type: a.type, calendar: c.name, id: c.id || '', label: c.name, of: a.label, primary: Boolean(c.primary) }))
      : [{ account: a.id, type: a.type, calendar: '', id: '', label: a.label, of: a.label, primary: false }];
  });
}

// a calendar's name on a button or in a line: its account's when that is enough (« iCloud »), else both (« Travail
// (iCloud) »); never the same for two calendars
function calendarName(c, all) {
  const short = (x) => (all.filter((y) => y.account === x.account).length === 1 || x.primary ? x.of || x.label : `${x.label} (${x.of})`);
  const name = short(c);
  const twins = all.filter((x) => short(x) === name);
  if (twins.length < 2) return name;
  const long = (x) => (x.label && x.label !== x.of ? `${x.label} (${x.of})` : name);
  return twins.filter((x) => long(x) === long(c)).length < 2 ? long(c) : `${long(c)} n° ${twins.indexOf(c) + 1}`;
}

module.exports = { noteName, freeNote, calendarName, eventCard, appended, resolveMail, deliver, MAX_BODY, LIMITS, resumeText, cleanAction, resolveAction, eventBlocked, writableCalendars, pickCalendar, outgoing, noteContent, icsFor, googleLink, knownAddress, canWriteMail, canWriteCalendar, writtenTo, Actions, TIDY_OPS, RECONNECT, RECURRING, RESYNC_SERIES };
