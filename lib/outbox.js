// Writing to a Gmail mailbox, always after the user's click on a card (lib/actions.js): send a mail
// (SMTP), save it as a draft (IMAP), tidy mails (IMAP: read, archive, trash; never a permanent delete).
// Outlook goes through Microsoft Graph instead (lib/microsoft.js).
'use strict';

const authError = (e) => /auth|credentials|login|invalid|535|534/i.test(String(e.responseText || e.response || e.message));

// the answered mail, quoted under the reply like a mail program does
function quote(reply) {
  if (!reply || !reply.text) return '';
  const when = new Date(reply.date).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' });
  return `\n\nLe ${when}, ${reply.from} a écrit :\n` + String(reply.text).split('\n').map((l) => `> ${l}`).join('\n');
}

// msg (lib/actions.js outgoing) -> the fields nodemailer takes
function message({ from, to, cc, subject, body, reply, files = [] }) {
  return {
    from, to, ...(cc && cc.length ? { cc } : {}), subject, text: body + quote(reply),
    ...(reply && reply.messageId ? { inReplyTo: reply.messageId, references: reply.messageId } : {}),
    attachments: files.map((f) => (f.content
      ? { filename: f.name, content: f.content, contentType: /^(?!message\/|multipart\/)[\w.+-]+\/[\w.+-]+$/.test(f.type || '') ? f.type : 'application/octet-stream' } // from a forwarded mail
      : { filename: f.name, path: f.path })),
  };
}

// the raw mail (RFC 822), attachments included: what an IMAP draft is made of
function buildMime(msg) {
  const MailComposer = require('nodemailer/lib/mail-composer');
  return new MailComposer(message(msg)).compile().build();
}

// did the mail stay here for sure? Refused by the server, or never connected. Anything else (a connection lost on the
// way) may have come after the server took it: `unsure`, never sent again by itself (lib/once.js send)
const NOT_SENT = /^(EAUTH|EENVELOPE|EDNS|EMESSAGE|ESTREAM|ETLS|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH)$/;
const stayed = (e) => e.responseCode >= 400 || NOT_SENT.test(e.code) || NOT_SENT.test(e.originalCode) || /Greeting never received|Connection timeout/i.test(e.message);

async function sendSmtp({ acct, password, msg, createTransport = require('nodemailer').createTransport }) {
  const transport = createTransport({
    host: acct.smtpHost || 'smtp.gmail.com', port: acct.smtpPort || 465, secure: acct.smtpSecure !== false,
    auth: password && typeof password === 'object' ? { type: 'OAuth2', user: acct.user, accessToken: password.accessToken } : { user: acct.user, pass: password },
    connectionTimeout: 30000, greetingTimeout: 20000, socketTimeout: 120000,
  });
  try {
    const info = await transport.sendMail(message({ from: acct.user, ...msg }));
    if (info.rejected && info.rejected.length) throw Object.assign(new Error(`Adresse refusée par le serveur : ${info.rejected.join(', ')}. Les autres ont reçu le mail.`), { left: true });
    return { messageId: info.messageId || null };
  } catch (e) {
    throw Object.assign(new Error(!authError(e) ? 'Envoi impossible : ' + e.message
      : typeof password === 'object' ? 'Gmail refuse la connexion pour l\'envoi : reconnecte le compte Google (bouton « Reconnecter »).'
        : 'Gmail refuse la connexion pour l\'envoi : vérifie le mot de passe d\'application du compte.'), e.left ? { unsure: true, left: true } : stayed(e) ? {} : { unsure: true });
  } finally {
    try { transport.close(); } catch { /* already closed */ }
  }
}

function imap({ acct, password, ImapFlow = require('imapflow').ImapFlow }) {
  const client = new ImapFlow({
    host: acct.host || 'imap.gmail.com', port: acct.port || 993, secure: acct.secure !== false,
    auth: require('./mail').imapAuth(acct, password), logger: false, emitLogs: false, connectionTimeout: 30000,
  });
  client.on('error', () => { /* reported by the awaited calls */ });
  return client;
}

// save the draft in the account's Drafts folder; never sends anything
async function appendDraft({ acct, password, mime, ImapFlow }) {
  const client = imap({ acct, password, ImapFlow });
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

/**
 * Mark as read, archive or move to the trash the messages `uids` of `box` (the mailbox Cortex synced:
 * Gmail's "All Mail"). Archive on Gmail removes the Inbox label; the trash keeps mails 30 days.
 */
async function tidyImap({ acct, password, op, uids, box, uidValidity, ImapFlow }) {
  if (!uids.length) return { done: 0 };
  const client = imap({ acct, password, ImapFlow });
  await client.connect();
  try {
    const boxes = await client.list();
    const lock = await client.getMailboxLock(box);
    try {
      if (uidValidity && String(client.mailbox.uidValidity) !== String(uidValidity)) throw new Error('La boîte a changé depuis la dernière synchronisation : relance la synchro du compte, puis redemande.');
      if (op === 'read') await client.messageFlagsAdd(uids, ['\\Seen'], { uid: true });
      else if (op === 'archive') {
        if (boxes.some((b) => b.path === box && b.specialUse === '\\All')) await client.messageFlagsRemove(uids, ['\\Inbox'], { uid: true, useLabels: true });
        else {
          const archive = boxes.find((b) => b.specialUse === '\\Archive') || boxes.find((b) => /(^|\/)(archive|archives)$/i.test(b.path));
          if (!archive) throw new Error('Dossier Archive introuvable dans cette boîte mail.');
          await client.messageMove(uids, archive.path, { uid: true });
        }
      } else if (op === 'trash') {
        const trash = boxes.find((b) => b.specialUse === '\\Trash') || boxes.find((b) => /(^|\/)(trash|corbeille|bin)$/i.test(b.path));
        if (!trash) throw new Error('Corbeille introuvable dans cette boîte mail.');
        await client.messageMove(uids, trash.path, { uid: true });
      } else throw new Error('Opération inconnue');
    } finally {
      lock.release();
    }
    return { done: uids.length };
  } finally {
    await client.logout().catch(() => {});
  }
}

module.exports = { message, quote, buildMime, sendSmtp, appendDraft, tidyImap };
