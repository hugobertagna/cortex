// Mail sync over IMAP (Gmail with an app password): the whole mailbox, newest first, text only.
// Attachments are never downloaded: only the text part of each message is fetched (BODYSTRUCTURE,
// then BODY[part] for a batch of messages that share the same part number).
// Cache: <data>/mail/<account>.jsonl (one message per line, appended) + <account>.state.json.
'use strict';
const fs = require('fs');
const path = require('path');

const BATCH = 100;
const SYSTEM_LABELS = { '\\Inbox': 'Boîte de réception', '\\Sent': 'Envoyés', '\\Starred': 'Suivis', '\\Important': 'Important', '\\Draft': 'Brouillons' };
const MAX_TEXT = 6000; // characters kept per message
// code 'auth': a new app password repairs it (« Changer le mot de passe » of the Accounts window)
const AUTH_REFUSED = "Identifiants refusés : vérifie l'adresse et le mot de passe d'application (pas ton mot de passe Google habituel). S'il marchait avant, il a peut-être été supprimé ou ton mot de passe Google a changé : crée-en un nouveau.";

// ---------- decoding ----------
function decodeQP(buf) {
  const s = buf.toString('latin1').replace(/=\r?\n/g, '');
  const out = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) { out.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; }
    else out.push(s.charCodeAt(i) & 0xff);
  }
  return Buffer.from(out);
}
function decodePart(buf, encoding, charset) {
  const enc = String(encoding || '').toLowerCase();
  let bytes = buf;
  if (enc === 'base64') bytes = Buffer.from(buf.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
  else if (enc === 'quoted-printable') bytes = decodeQP(buf);
  let cs = String(charset || 'utf-8').toLowerCase().replace(/^"|"$/g, '');
  if (cs === 'us-ascii' || cs === 'ascii') cs = 'utf-8';
  try { return new TextDecoder(cs).decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
}
const ENT = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", euro: '€', pound: '£', cent: '¢', yen: '¥',
  rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', sbquo: '‚', bdquo: '„', laquo: '«', raquo: '»', hellip: '…',
  mdash: '—', ndash: '–', minus: '−', times: '×', divide: '÷', plusmn: '±', deg: '°', middot: '·', bull: '•',
  copy: '©', reg: '®', trade: '™', sect: '§', para: '¶', iexcl: '¡', iquest: '¿', shy: '', zwnj: '', zwj: '',
  oelig: 'œ', OElig: 'Œ', aelig: 'æ', AElig: 'Æ', szlig: 'ß', sup2: '²', sup3: '³', frac12: '½', frac14: '¼', frac34: '¾',
};
// &eacute; &Ucirc; &ccedil; ... : letter + accent, composed
const ACCENT = { acute: '́', grave: '̀', circ: '̂', uml: '̈', cedil: '̧', tilde: '̃', ring: '̊' };
const entity = (m, d, h, n) => {
  if (d) return String.fromCodePoint(Number(d));
  if (h) return String.fromCodePoint(parseInt(h, 16));
  if (ENT[n] !== undefined) return ENT[n];
  if (ENT[n.toLowerCase()] !== undefined) return ENT[n.toLowerCase()];
  const a = n.match(/^([a-zA-Z])(acute|grave|circ|uml|cedil|tilde|ring)$/);
  return a ? (a[1] + ACCENT[a[2]]).normalize('NFC') : m;
};
function htmlToText(html) {
  return String(html)
    .replace(/<(head|style|script|title)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6]|table|blockquote)>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '- ')
    .replace(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href, txt) => (/\S/.test(txt.replace(/<[^>]+>/g, '')) ? txt : href))
    .replace(/<[^>]+>/g, '')
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z][a-z0-9]*));/gi, entity);
}
function tidy(text) {
  return String(text)
    .replace(/\r/g, '')
    .replace(/[ \t ]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TEXT);
}

// the part holding the readable text: text/plain first, else text/html; never an attachment
function textPart(node) {
  const found = { plain: null, html: null };
  const walk = (n) => {
    if (!n) return;
    const type = String(n.type || '').toLowerCase();
    if (n.childNodes?.length) { n.childNodes.forEach(walk); return; }
    if (String(n.disposition || '').toLowerCase() === 'attachment') return;
    const info = { part: n.part || '1', encoding: n.encoding, charset: n.parameters?.charset, html: type === 'text/html', size: n.size || 0 };
    if (type === 'text/plain' && !found.plain) found.plain = info;
    else if (type === 'text/html' && !found.html) found.html = info;
  };
  walk(node);
  return found.plain || found.html;
}

// ---------- sync ----------
/**
 * Fetch the messages of the account that are not in the cache yet.
 * opts: { dir, acct, password, ImapFlow (injectable), onProgress({done, total}), onBatch(records) , signal }
 */
async function syncMail({ dir, acct, password, ImapFlow = require('imapflow').ImapFlow, onProgress = () => {}, onBatch = () => {}, signal }) {
  const mailDir = path.join(dir, 'mail');
  fs.mkdirSync(mailDir, { recursive: true });
  const cacheFile = path.join(mailDir, acct.id + '.jsonl');
  const stateFile = path.join(mailDir, acct.id + '.state.json');
  let state = {};
  try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { /* first sync */ }

  const client = new ImapFlow({
    host: acct.host || 'imap.gmail.com', port: acct.port || 993, secure: acct.secure !== false, // secure: false only for local tests
    auth: { user: acct.user, pass: password }, logger: false, emitLogs: false,
    connectionTimeout: 30000, greetingTimeout: 20000, socketTimeout: 120000,
  });
  client.on('error', () => { /* reported by the awaited calls */ });
  try {
    await client.connect();
  } catch (e) {
    const auth = /auth|credentials|login|invalid/i.test(String(e.responseText || e.message));
    if (auth) throw Object.assign(new Error(AUTH_REFUSED), { code: 'auth' });
    throw new Error('Connexion impossible au serveur de mails : ' + e.message);
  }
  let added = 0;
  try {
    const boxes = await client.list();
    const all = boxes.find((b) => b.specialUse === '\\All'); // Gmail "All Mail": every message once
    const box = all ? all.path : 'INBOX';
    const lock = await client.getMailboxLock(box);
    try {
      const uidValidity = String(client.mailbox.uidValidity);
      if (state.box !== box || state.uidValidity !== uidValidity) { // new mailbox or renumbered: start over
        state = { box, uidValidity, complete: 0 };
        fs.writeFileSync(cacheFile, '');
      }
      const have = new Set();
      let uids;
      if (state.complete && state.maxUid) {
        // mailbox already fully synced: only what came after (no need to re-read the whole cache)
        uids = ((await client.search({ uid: `${state.maxUid + 1}:*` }, { uid: true })) || []).filter((u) => u > state.maxUid);
      } else {
        // first sync, or an interrupted one: whatever is not in the cache yet
        for (const line of fs.readFileSync(cacheFile, 'utf8').split('\n')) { const m = line.match(/"uid":(\d+)/); if (m) have.add(Number(m[1])); }
        uids = (await client.search({ all: true }, { uid: true })) || [];
      }
      const todo = uids.filter((u) => !have.has(u)).sort((a, b) => b - a); // newest first
      const top = uids.reduce((m, u) => Math.max(m, u), state.maxUid || 0);
      const total = todo.length;
      onProgress({ done: 0, total, cached: have.size });
      for (let i = 0; i < todo.length; i += BATCH) {
        if (signal?.aborted) break;
        const batch = todo.slice(i, i + BATCH);
        const metas = [];
        for await (const msg of client.fetch(batch, { uid: true, envelope: true, internalDate: true, bodyStructure: true, labels: true }, { uid: true })) metas.push(msg);
        metas.sort((a, b) => b.uid - a.uid); // the server answers in its own order: keep newest first
        // one BODY[part] fetch per part number shared by several messages
        const byPart = new Map();
        for (const m of metas) {
          const tp = textPart(m.bodyStructure);
          m._tp = tp;
          if (tp && tp.size < 5e6) { if (!byPart.has(tp.part)) byPart.set(tp.part, []); byPart.get(tp.part).push(m.uid); }
        }
        const bodies = new Map();
        for (const [part, list] of byPart) {
          for await (const msg of client.fetch(list, { uid: true, bodyParts: [part] }, { uid: true })) {
            const buf = msg.bodyParts?.get(part) || msg.bodyParts?.get(part.toLowerCase());
            if (buf) bodies.set(msg.uid, buf);
          }
        }
        const records = metas.map((m) => {
          const tp = m._tp;
          let text = '';
          if (tp && bodies.has(m.uid)) {
            const raw = decodePart(bodies.get(m.uid), tp.encoding, tp.charset);
            text = tidy(tp.html ? htmlToText(raw) : raw);
          }
          const env = m.envelope || {};
          return {
            uid: m.uid, date: (env.date || m.internalDate || new Date(0)).toISOString?.() || String(env.date),
            from: (env.from || [])[0] || null, to: env.to || [], cc: env.cc || [], subject: env.subject || '',
            labels: [...(m.labels || [])].filter((l) => l !== '\\All').map((l) => SYSTEM_LABELS[l] || l.replace(/^\\/, '')),
            messageId: env.messageId || null, text,
          };
        });
        fs.appendFileSync(cacheFile, records.map((r) => JSON.stringify(r)).join('\n') + '\n');
        added += records.length;
        onBatch(records);
        onProgress({ done: Math.min(i + BATCH, total), total, cached: have.size + added });
      }
      if (!signal?.aborted) { state.complete = Date.now(); state.maxUid = top; }
      fs.writeFileSync(stateFile, JSON.stringify(state));
    } finally {
      lock.release();
    }
  } finally {
    try { await client.logout(); } catch { client.close(); }
  }
  return { added };
}

// quick check of the credentials when an account is added (connect, log in, log out)
async function testMail({ acct, password, ImapFlow = require('imapflow').ImapFlow }) {
  const client = new ImapFlow({ host: acct.host || 'imap.gmail.com', port: acct.port || 993, secure: acct.secure !== false, auth: { user: acct.user, pass: password }, logger: false, connectionTimeout: 30000 });
  client.on('error', () => {});
  try { await client.connect(); }
  catch (e) {
    const auth = /auth|credentials|login|invalid/i.test(String(e.responseText || e.message));
    if (auth) throw Object.assign(new Error(AUTH_REFUSED), { code: 'auth' });
    throw new Error('Connexion impossible au serveur de mails : ' + e.message);
  }
  try { await client.logout(); } catch { client.close(); }
}

module.exports = { syncMail, testMail, textPart, decodePart, htmlToText, tidy };
