// Gmail-like IMAP sync against hoodiecrow (a real IMAP server, local, fake mailbox).
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const hoodiecrow = require('./env').hoodiecrow();
const { syncMail } = require(repo + '/lib/mail');
const { ImapFlow } = require(repo + '/node_modules/imapflow');

const b64 = (s, enc = 'utf8') => Buffer.from(s, enc).toString('base64').replace(/.{76}/g, '$&\r\n');
// headers: non-ASCII as RFC 2047 encoded-words (what mail servers send); raw kept as UTF-8 bytes
const ew = (v) => (/[^\x00-\x7f]/.test(v) ? v.replace(/^(.*?)( <[^>]+>)?$/, (_, t, a) => `=?UTF-8?B?${Buffer.from(t).toString('base64')}?=${a || ''}`) : v);
const msg = (headers, body) => Buffer.from(Object.entries(headers).map(([k, v]) => `${k}: ${ew(v)}`).join('\r\n') + '\r\n\r\n' + body, 'utf8').toString('binary');
const date = (d) => new Date(d).toUTCString().replace('GMT', '+0000');
const attachment = b64(Buffer.alloc(300000, 7).toString('latin1'), 'latin1');
const messages = [
  { raw: msg({ From: 'Free <factures@free.fr>', To: 'moi@example.com', Subject: '=?UTF-8?B?' + Buffer.from('Votre facture de décembre').toString('base64') + '?=', Date: date('2026-11-02T09:00:00Z'), 'Content-Type': 'text/plain; charset=utf-8', 'Content-Transfer-Encoding': 'quoted-printable', 'Message-ID': '<1@free.fr>' },
      'Montant : 29,99 =E2=82=AC. Pr=C3=A9l=C3=A8vement le 5.\r\nMerci de votre confiance, cette ligne est longue et coup=\r\n=C3=A9e.'), internaldate: '2026-11-02T09:00:00Z' },
  { raw: msg({ From: 'Marie <marie@example.com>', To: 'moi@example.com', Subject: 'Week-end ski', Date: date('2026-11-10T18:00:00Z'), 'MIME-Version': '1.0', 'Content-Type': 'multipart/alternative; boundary="b1"' },
      '--b1\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nOn part à Chamonix le 12 décembre ?\r\n--b1\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>HTML version</p>\r\n--b1--\r\n'), internaldate: '2026-11-10T18:00:00Z' },
  { raw: msg({ From: 'Boutique <news@shop.fr>', To: 'moi@example.com', Subject: 'Promo', Date: date('2026-11-20T08:00:00Z'), 'MIME-Version': '1.0', 'Content-Type': 'text/html; charset=iso-8859-1', 'Content-Transfer-Encoding': 'base64' },
      b64('<html><head><style>p{color:red}</style></head><body><p>Soldes d&eacute;but&eacute;s : &minus;30&nbsp;% sur le mat&eacute;riel</p><p><a href="https://shop.fr/x">Voir</a></p></body></html>', 'latin1')), internaldate: '2026-11-20T08:00:00Z' },
  { raw: msg({ From: 'Agence <loc@agence.fr>', To: 'moi@example.com', Subject: 'Bail signé', Date: date('2026-11-25T10:00:00Z'), 'MIME-Version': '1.0', 'Content-Type': 'multipart/mixed; boundary="m1"' },
      '--m1\r\nContent-Type: multipart/alternative; boundary="a1"\r\n\r\n--a1\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nVoici le bail signé pour l\'appartement de Lyon.\r\n--a1\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>bail</p>\r\n--a1--\r\n--m1\r\nContent-Type: application/pdf; name="bail.pdf"\r\nContent-Disposition: attachment; filename="bail.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n' + attachment + '\r\n--m1--\r\n'), internaldate: '2026-11-25T10:00:00Z' },
];
const storage = (msgs) => ({
  INBOX: { messages: [] },
  '': { separator: '/', folders: { '[Gmail]': { flags: ['\\Noselect'], folders: { 'All Mail': { 'special-use': '\\All', messages: msgs }, 'Sent Mail': { 'special-use': '\\Sent' } } } } },
});

const start = (msgs) => new Promise((resolve) => {
  const server = hoodiecrow({ plugins: ['SPECIAL-USE', 'X-GM-EXT-1', 'ID', 'UIDPLUS'], storage: storage(msgs) });
  server.listen(0, '127.0.0.1', () => resolve(server));
});

(async () => {
  const dir = fs.mkdtempSync(path.join(scratch, 'mail-'));
  let server = await start(messages);
  const acct = { id: 'gm1', label: 'Gmail', user: 'testuser', host: '127.0.0.1', port: server.address().port, secure: false };
  // wrong password
  await assert.rejects(() => syncMail({ dir, acct, password: 'nope', ImapFlow }), (e) => /Identifiants refusés/.test(e.message) && e.code === 'auth'); // a new app password repairs it

  // first sync: newest first, text only
  const batches = [];
  const progress = [];
  const r = await syncMail({ dir, acct, password: 'testpass', ImapFlow, onBatch: (recs) => batches.push(recs), onProgress: (p) => progress.push(p) });
  assert.strictEqual(r.added, 4);
  const recs = fs.readFileSync(path.join(dir, 'mail/gm1.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const by = (s) => recs.find((x) => x.subject === s);
  assert.strictEqual(recs[0].subject, 'Bail signé', 'newest first');
  assert.strictEqual(by('Votre facture de décembre').text, 'Montant : 29,99 €. Prélèvement le 5.\nMerci de votre confiance, cette ligne est longue et coupée.');
  assert.strictEqual(by('Week-end ski').text, 'On part à Chamonix le 12 décembre ?', 'text/plain preferred over html');
  assert.match(by('Promo').text, /^Soldes débutés : −30 % sur le matériel\nVoir$/);
  assert.ok(!/color:red/.test(by('Promo').text), 'style removed');
  assert.strictEqual(by('Bail signé').text, "Voici le bail signé pour l'appartement de Lyon.");
  const bigLine = fs.readFileSync(path.join(dir, 'mail/gm1.jsonl'), 'utf8').length;
  assert.ok(bigLine < 5000, `attachment never stored (${bigLine} bytes)`);
  assert.strictEqual(by('Week-end ski').from.address, 'marie@example.com');
  assert.ok(progress.at(-1).done === 4 && progress.at(-1).total === 4);
  // second sync: nothing new
  assert.strictEqual((await syncMail({ dir, acct, password: 'testpass', ImapFlow })).added, 0);
  // a new message arrives (server restarted with it): only it is fetched
  server.close();
  server = await start([...messages, { raw: msg({ From: 'Moi <moi@example.com>', To: 'hugo@example.com', Subject: 'Démo Cortex', Date: date('2026-11-29T10:00:00Z'), 'Content-Type': 'text/plain; charset=utf-8' }, 'On montre la recherche par le sens jeudi.'), internaldate: '2026-11-29T10:00:00Z' }]);
  acct.port = server.address().port;
  const r3 = await syncMail({ dir, acct, password: 'testpass', ImapFlow });
  // a restarted hoodiecrow has a new UIDVALIDITY unless fixed: then the cache restarts from scratch (5 mails)
  const all = fs.readFileSync(path.join(dir, 'mail/gm1.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.strictEqual(all.length, 5, 'no duplicates');
  assert.ok(all.some((x) => x.subject === 'Démo Cortex'));
  console.log(`mail sync OK (second server: ${r3.added} fetched)`);
  server.close();
})().catch((e) => { console.error(e); process.exit(1); });
