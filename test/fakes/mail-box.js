// Une fausse boîte Gmail (hoodiecrow) pour les règles de rangement : test_mail_rules, test_mail_rules_page. Tout est
// inventé. `labels(objet)` et `inbox()` disent ce que la boîte contient vraiment, sans passer par Cortex.
'use strict';
const env = require('../env');

const DAY = 864e5;
const PASS = (d) => `mx.google.com; dkim=pass header.i=@${d} header.s=s1; spf=pass smtp.mailfrom=envoi@${d}; dmarc=pass (p=REJECT) header.from=${d}`;
let n = 0;
function mail({ from, to = 'moi@gmail.com', subject, at = 1, auth, more = [], text = 'Bonjour.', labels = ['\\Inbox'], id = null, seen = true }) {
  const domain = /@([^>\s]+)/.exec(from)[1];
  const lines = [...[].concat(auth === undefined ? PASS(domain) : auth || []).map((a) => `Authentication-Results: ${a}`), ...more,
    `From: ${from}`, `To: ${to}`, `Subject: =?UTF-8?B?${Buffer.from(subject).toString('base64')}?=`, `Date: ${new Date(Date.now() - at * DAY).toUTCString()}`, `Message-ID: ${id || `<m${++n}@${domain}>`}`,
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '', text, ''];
  return { raw: Buffer.from(lines.join('\r\n')), 'X-GM-LABELS': labels.map(utf7), flags: seen ? ['\\Seen'] : [], subject };
}
// un nom de dossier tel que le protocole l'écrit : « Été » → « &AMk-t&AOk- »
const utf7 = (s) => s.replace(/&/g, '&-').replace(/[^\x20-\x7e]+/g, (x) => `&${Buffer.from(x, 'utf16le').swap16().toString('base64').replace(/=+$/, '').replace(/\//g, ',')}-`);
const read7 = (s) => s.replace(/&([^-]+)-/g, (_, x) => Buffer.from(x.replace(/,/g, '/'), 'base64').swap16().toString('utf16le'));
const LIST = ['List-ID: equipe/projet <projet.equipe.github.com>', 'Precedence: list'];
const git = (i, o = {}) => mail({ from: `"Camille" <notifications@github.com>`, subject: `[equipe/projet] Corrige la page ${i} (GitHub #${i})`, at: 0.2 + i, more: LIST, text: 'Fusionné.', ...o });

/** messages: ceux de « Tous les messages » ; folders: { nom: [non lus, lus] } → { port, server, all, labels, inbox, made, close } */
async function fakeGmail(messages, folders = {}) {
  const dirs = Object.fromEntries(Object.entries(folders).map(([name, [unseen, read]]) => [utf7(name), {
    messages: Array.from({ length: unseen + read }, (_, i) => ({ raw: Buffer.from('Subject: x\r\n\r\nx'), flags: i < unseen ? [] : ['\\Seen'] })) }]));
  const server = env.hoodiecrow()({ plugins: ['SPECIAL-USE', 'X-GM-EXT-1', 'UIDPLUS'], users: { 'moi@gmail.com': { password: 'testpass' } }, storage: { INBOX: { messages: [] }, '': { separator: '/', folders: { ...dirs, '[Gmail]': { flags: ['\\Noselect'], folders: {
    Brouillons: { 'special-use': '\\Drafts', messages: [] }, Corbeille: { 'special-use': '\\Trash', messages: [] }, 'Tous les messages': { 'special-use': '\\All', messages: messages.map(({ subject: _, ...m }) => m) } } } } } } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const all = () => server.folderCache['[Gmail]/Tous les messages'].messages;
  const subjectOf = (m) => Buffer.from(/^Subject: =\?UTF-8\?B\?([^?]*)\?=/m.exec(String(m.raw))[1], 'base64').toString();
  const find = (subject) => all().find((m) => subjectOf(m) === subject);
  return {
    server, port: server.address().port, all, find,
    labels: (subject) => find(subject)['X-GM-LABELS'].filter((l) => l !== '\\All').map(read7).sort(),
    inbox: () => all().filter((m) => m['X-GM-LABELS'].includes('\\Inbox')).map(subjectOf).sort(),
    flags: (subject) => [...find(subject).flags],
    add: (m) => server.appendMessage('[Gmail]/Tous les messages', m.flags, undefined, m.raw, false, { 'X-GM-LABELS': m['X-GM-LABELS'] }),
    made: () => Object.keys(server.folderCache),
    close: () => new Promise((r) => server.close(r)),
  };
}
// retient le prochain geste de Cortex sur la boîte (messageFlagsAdd : l'étiquette ; messageFlagsRemove : hors de la boîte de
// réception) jusqu'à go() ; reached : il en est là. fail : la boîte refuse, une fois relâchée
function hold(step, { fail = false } = {}) {
  const P = require('imapflow').ImapFlow.prototype;
  const real = P[step];
  let go; let here;
  const gate = new Promise((r) => { go = r; });
  const reached = new Promise((r) => { here = r; });
  P[step] = async function (...a) { P[step] = real; here(); await gate; if (fail) throw Object.assign(new Error('Command failed'), { responseText: 'Refusé' }); return real.apply(this, a); };
  return { reached, go };
}
const account = (port) => ({ id: 'g1', type: 'gmail', label: 'Gmail', user: 'moi@gmail.com', secret: 'plain:' + Buffer.from('testpass').toString('base64'), host: '127.0.0.1', port, secure: false });

module.exports = { mail, git, LIST, PASS, fakeGmail, account, hold };
