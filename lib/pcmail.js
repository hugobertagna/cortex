// The mailboxes a PC reads in its Outlook (classic) and copies to the server: the school's mail, when the school
// lets no other application in (« Approbation administrateur requise »). On the PC, scripts/outlook-pc-sync.ps1
// writes the new mails as JSON lines in <inbox>/<address>/<time>.jsonl and copies them here (rclone, SSH);
// the server reads them like a mailbox (account type « outlookpc », one per address, found on its own).
// What Cortex writes (a reply, a draft) goes to <outbox>/<time>.json: the PC sends it through Outlook, then
// deletes it. Nothing here talks to Microsoft.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { tidy } = require('./mail');

const ADDRESS = /^[^@\s/\\]+@[^@\s/\\]+\.[^@\s/\\]+$/;
const MAX_TEXT = 20000;

function inboxDir() {
  if (process.env.CORTEX_PCMAIL_DIR) return process.env.CORTEX_PCMAIL_DIR;
  return process.env.CORTEX_SERVER === '1' ? '/srv/cortex-ecole/mail' : null;
}
function outboxDir() {
  if (process.env.CORTEX_PCMAIL_OUTBOX) return process.env.CORTEX_PCMAIL_OUTBOX;
  return process.env.CORTEX_SERVER === '1' ? '/srv/cortex-ecole/outbox' : null;
}

/** The addresses a PC copies mails for (a folder each), lower case. */
function addresses(dir = inboxDir()) {
  if (!dir) return [];
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && ADDRESS.test(e.name)).map((e) => e.name.toLowerCase());
  } catch { return []; }
}

const readJson = (file, empty) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return empty; } };
const addr = (a) => (a && typeof a === 'object' ? { name: String(a.name || '').slice(0, 200), address: String(a.address || '').slice(0, 320) } : null);

// a line written by the PC -> the record Cortex keeps (lib/mail.js shape), without its uid yet
function record(r) {
  if (!r || typeof r !== 'object' || !r.key) return null;
  const d = new Date(r.date);
  return {
    date: Number.isNaN(d.getTime()) ? new Date(0).toISOString() : d.toISOString(),
    from: addr(r.from), to: (Array.isArray(r.to) ? r.to : []).map(addr).filter(Boolean),
    cc: (Array.isArray(r.cc) ? r.cc : []).map(addr).filter(Boolean), subject: String(r.subject || '').slice(0, 500),
    labels: (Array.isArray(r.labels) ? r.labels : []).map(String).slice(0, 10),
    messageId: r.messageId ? String(r.messageId) : null, text: tidy(String(r.text || '')).slice(0, MAX_TEXT), att: [],
  };
}

/**
 * Reads the files the PC copied since the last time; each mail once (its key: the PC's Outlook id, hashed).
 * The files stay (the folder is the PC's, read only here): the names already read are kept in the state.
 */
async function syncPcMail({ dir, acct, inbox = inboxDir(), onBatch = () => {}, onProgress = () => {} }) {
  const from = path.join(inbox || '', acct.user || '');
  if (!inbox || !acct.user || !fs.existsSync(from)) {
    const e = new Error("Aucun mail reçu de l'Outlook du PC pour l'instant : le PC doit être allumé, Outlook ouvert.");
    e.code = 'pcmail-none';
    throw e;
  }
  const mailDir = path.join(dir, 'mail');
  fs.mkdirSync(mailDir, { recursive: true });
  const cacheFile = path.join(mailDir, acct.id + '.jsonl');
  const stateFile = path.join(mailDir, acct.id + '.state.json');
  const state = readJson(stateFile, {});
  const done = new Set(state.files || []);
  const keys = new Set(state.keys || []);
  let maxUid = state.maxUid || 0;
  const files = fs.readdirSync(from).filter((f) => f.endsWith('.jsonl') && !done.has(f)).sort();
  onProgress({ done: 0, total: files.length });
  let added = 0;
  for (const [i, f] of files.entries()) {
    const records = [];
    let text = '';
    try { text = fs.readFileSync(path.join(from, f), 'utf8'); } catch { continue; } // still being copied: next time
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let raw;
      try { raw = JSON.parse(line); } catch { continue; }
      const rec = record(raw);
      if (!rec || keys.has(String(raw.key))) continue;
      keys.add(String(raw.key));
      records.push({ uid: ++maxUid, ...rec });
    }
    if (records.length) {
      fs.appendFileSync(cacheFile, records.map((r) => JSON.stringify(r)).join('\n') + '\n');
      added += records.length;
      onBatch(records);
    }
    done.add(f);
    onProgress({ done: i + 1, total: files.length });
  }
  fs.writeFileSync(stateFile, JSON.stringify({ files: [...done], keys: [...keys], maxUid, synced: Date.now() }));
  return { added };
}

/**
 * A mail to send (or keep as a draft) through the PC's Outlook: written to the outbox, which the PC empties.
 * msg: lib/actions.js outgoing ({ to, cc, subject, body, reply, files }).
 */
function queue({ acct, msg, send, outbox = outboxDir() }) {
  if (!outbox) throw new Error("L'envoi par l'Outlook du PC n'est pas réglé sur ce serveur.");
  if (msg.files && msg.files.length) throw new Error("Les pièces jointes ne passent pas par l'Outlook du PC : envoie ce mail depuis Outlook.");
  const list = (x) => (Array.isArray(x) ? x : x ? [x] : []).map((v) => (typeof v === 'object' ? v.address : String(v))).filter(Boolean);
  const job = {
    from: acct.user, send: Boolean(send), to: list(msg.to), cc: list(msg.cc), subject: String(msg.subject || ''),
    body: String(msg.body || ''), replyTo: msg.reply && msg.reply.messageId ? String(msg.reply.messageId) : null, at: new Date().toISOString(),
  };
  if (!job.to.length) throw new Error('Aucun destinataire.');
  fs.mkdirSync(outbox, { recursive: true });
  const name = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json`;
  const tmp = path.join(outbox, '.' + name);
  fs.writeFileSync(tmp, JSON.stringify(job));
  fs.renameSync(tmp, path.join(outbox, name)); // whole, or not there: the PC never takes half a file
  return { queued: true, file: name };
}

module.exports = { inboxDir, outboxDir, addresses, syncPcMail, queue, record };
