// Accounts end to end: Gmail-like IMAP (hoodiecrow) + iCal link, real DPAPI, items in the vault.
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
process.env.CORTEX_DATA_DIR = fs.mkdtempSync(path.join(scratch, 'data-'));
const hoodiecrow = require('./env').hoodiecrow();
const { Vault } = require(repo + '/lib/vault');
const { Accounts } = require(repo + '/lib/accounts');
const mail = require(repo + '/lib/mail');
const { dataDir } = require(repo + '/lib/items');

const raw = (subject, body, d) => Buffer.from(`From: Free <factures@free.fr>\r\nTo: moi@example.com\r\nSubject: =?UTF-8?B?${Buffer.from(subject).toString('base64')}?=\r\nDate: ${new Date(d).toUTCString()}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${body}`, 'utf8').toString('binary');
const imap = hoodiecrow({ plugins: ['SPECIAL-USE', 'X-GM-EXT-1'], storage: { INBOX: { messages: [] }, '': { separator: '/', folders: { '[Gmail]': { flags: ['\\Noselect'], folders: { Brouillons: { 'special-use': '\\Drafts', messages: [] }, 'All Mail': { 'special-use': '\\All', messages: [
  { raw: raw('Commande Raspberry Pi 5 expédiée', 'Votre Raspberry Pi 5 8 Go a été expédié. Livraison prévue le 4 décembre.', '2026-11-28T10:00:00Z') },
  { raw: raw('Facture Free', 'Montant 29,99 €', '2026-11-02T10:00:00Z') },
] } } } } } } });
const ics = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:a@g\r\nDTSTART:20261203T133000Z\r\nDTEND:20261203T140000Z\r\nSUMMARY:Dentiste\r\nEND:VEVENT\r\nEND:VCALENDAR';
const web = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/calendar' }); res.end(ics); });

const until = async (fn) => { for (let i = 0; i < 300; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error('timeout'); };
imap.listen(0, '127.0.0.1', () => web.listen(0, '127.0.0.1', async () => {
  try {
    const root = fs.mkdtempSync(path.join(scratch, 'av-'));
    const vault = new Vault(root).scan();
    const changes = [];
    const port = imap.address().port;
    // the account config would point at imap.gmail.com: route it to the local mock for the test
    const deps = { mail: { ...mail,
      testMail: (o) => mail.testMail({ ...o, acct: { ...o.acct, host: '127.0.0.1', port, secure: false } }),
      syncMail: (o) => mail.syncMail({ ...o, acct: { ...o.acct, host: '127.0.0.1', port, secure: false } }) } };
    const acc = new Accounts(vault, { onChange: () => {}, onItems: (ids) => changes.push(...ids), deps });
    // after a full sync, whoever listens (the deduction) is told once
    let synced = 0;
    acc.onSynced = () => { synced++; };
    await acc.syncAll();
    assert.strictEqual(synced, 1, 'onSynced after syncAll');
    await assert.rejects(() => acc.add({ type: 'gmail', user: 'testuser@x.fr', password: 'mauvaispass' }), /Identifiants refusés/);
    assert.strictEqual(acc.list().length, 0, 'a failed test adds nothing');
    // hoodiecrow knows "testuser"/"testpass": spaces in the app password are removed
    await assert.rejects(() => acc.add({ type: 'gmail', user: 'pas-une-adresse', password: 'x' }), /Adresse/);
    const g = await acc.add({ type: 'gmail', label: 'Gmail perso', user: 'testuser@x.fr', password: 'test pass' }).catch(async (e) => {
      // hoodiecrow's user is "testuser" (no domain): retry with that login
      throw e;
    }).catch(() => null);
    let gid = g?.id;
    if (!gid) { // the mock only accepts the login "testuser"
      const a2 = await acc.add({ type: 'gmail', label: 'Gmail perso', user: 'testuser@x', password: 'testpass' }).catch((e) => e);
      assert.ok(!(a2 instanceof Error) || /Adresse|Identifiants/.test(a2.message));
    }
    // simplest: patch the user name the mock expects
    deps.mail.testMail = (o) => mail.testMail({ ...o, acct: { ...o.acct, user: 'testuser', host: '127.0.0.1', port, secure: false } });
    deps.mail.syncMail = (o) => mail.syncMail({ ...o, acct: { ...o.acct, user: 'testuser', host: '127.0.0.1', port, secure: false } });
    const added = await acc.add({ type: 'gmail', label: 'Gmail perso', user: 'moi@gmail.com', password: 'test pass' });
    gid = added.id;
    await until(() => !acc.running.has(gid) && acc.list().find((a) => a.id === gid).lastSync);
    const st = acc.list().find((a) => a.id === gid);
    assert.strictEqual(st.count, 2); assert.strictEqual(st.error, null);
    // a mail draft prepared by the assistant lands in the Drafts folder, never sent
    const outbox = require(repo + '/lib/outbox');
    const smtp = []; const tidied = [];
    acc.deps.outbox = { ...outbox,
      appendDraft: (o) => outbox.appendDraft({ ...o, acct: { ...o.acct, user: 'testuser', host: '127.0.0.1', port, secure: false } }),
      sendSmtp: async (o) => { smtp.push(o); return { messageId: '<x@gmail.com>' }; },
      tidyImap: async (o) => { tidied.push(o); return { done: o.uids.length }; } };
    const letter = { to: ['secretariat@cabinet.fr'], cc: [], subject: 'Rendez-vous', body: 'Bonjour', reply: null, files: [] };
    const dr = await acc.mail(gid, letter);
    assert.strictEqual(dr.box, '[Gmail]/Brouillons');
    {
      const { ImapFlow } = require('imapflow');
      const c = new ImapFlow({ host: '127.0.0.1', port, secure: false, auth: { user: 'testuser', pass: 'testpass' }, logger: false });
      await c.connect();
      const s = await c.status('[Gmail]/Brouillons', { messages: true });
      await c.logout();
      assert.strictEqual(s.messages, 1, 'one draft saved');
    }
    assert.strictEqual(smtp.length, 0, 'a draft sends nothing');
    await assert.rejects(() => acc.mail('nope', letter), /introuvable/);
    // sent only when asked to (the user's click on the card), with the account's own password
    assert.deepStrictEqual(await acc.mail(gid, letter, { send: true }), { sent: true });
    assert.deepStrictEqual([smtp.length, smtp[0].acct.user, smtp[0].password, smtp[0].msg], [1, 'moi@gmail.com', 'testpass', letter]);
    // the secret is stored encrypted, never in clear, never sent to the page
    const cfg = fs.readFileSync(path.join(dataDir(root), 'accounts.json'), 'utf8');
    assert.ok(!cfg.includes('testpass') && (process.platform === 'win32' ? /dpapi:/ : /plain:/).test(cfg));
    assert.ok(!JSON.stringify(acc.list()).includes('dpapi'));
    // mails: searchable, readable, kept out of the notes and of the vault folder
    const hit = vault.search('raspberry livraison'); console.log('HITS', hit.map((h) => h.id), [...vault.items.keys()]);
    assert.strictEqual(hit.length, 1); assert.match(hit[0].id, /^Mail\/Gmail perso\/2026-11-28 Commande Raspberry Pi 5 expédiée · \d+$/);
    assert.strictEqual(vault.read(hit[0].id).kind, 'mail');
    assert.ok(!vault.notes.has(hit[0].id));
    assert.ok(!fs.readdirSync(root).some((f) => /mail/i.test(f)), 'nothing written in the vault');
    assert.ok(changes.includes(hit[0].id), 'search by meaning told');
    assert.deepStrictEqual(vault.search('raspberry', { withItems: false }), []);
    assert.strictEqual(vault.search('montant type:mail').length, 1);
    assert.strictEqual(vault.search('factures type:mail').length, 2, 'sender address is searchable');
    assert.throws(() => vault.write(hit[0].id, 'x'), /ne se modifie pas/);
    // calendar link
    const cal = await acc.add({ type: 'ics', label: 'Google', url: `http://127.0.0.1:${web.address().port}/basic.ics` });
    await until(() => acc.list().find((a) => a.id === cal.id).lastSync);
    assert.ok(!fs.readFileSync(path.join(dataDir(root), 'accounts.json'), 'utf8').includes('basic.ics'), 'private link encrypted');
    const ev = vault.search('dentiste type:agenda');
    assert.strictEqual(ev.length, 1); assert.match(ev[0].id, /^Agenda\/Google\/2026-12-03 \d\dh30 Dentiste · /);
    // another process (MCP) sees the same items from the caches
    const v2 = new Vault(root).scan();
    assert.strictEqual([...v2.items.values()].filter((i) => i.kind === 'mail').length, 2);
    assert.strictEqual([...v2.items.values()].filter((i) => i.kind === 'event').length, 1);
    // an agenda branched by its iCal link is read-only; a calendar account sends no mail
    await assert.rejects(() => acc.eventWrite(cal.id, 'create', { ev: { title: 'X' } }), /lecture seule/);
    await assert.rejects(() => acc.mail(cal.id, letter, { send: true }), /ne permet pas d'écrire/);
    await assert.rejects(() => acc.tidy(cal.id, 'trash', []), /ne permet pas de ranger/);
    // tidying: marked as read changes nothing here; the trash takes the mail out of Cortex (cache included)
    const mails = () => [...vault.items.values()].filter((i) => i.kind === 'mail');
    const [pi, free] = [mails().find((i) => /Raspberry/.test(i.title)), mails().find((i) => /Facture/.test(i.title))];
    const state = JSON.parse(fs.readFileSync(path.join(dataDir(root), 'mail', gid + '.state.json'), 'utf8'));
    assert.deepStrictEqual(await acc.tidy(gid, 'read', [pi, free]), { done: 2 });
    assert.deepStrictEqual([tidied[0].op, tidied[0].uids, tidied[0].box, tidied[0].uidValidity, tidied[0].password], ['read', [pi.mail.uid, free.mail.uid], state.box, state.uidValidity, 'testpass']);
    assert.strictEqual(mails().length, 2);
    assert.deepStrictEqual(await acc.tidy(gid, 'archive', [pi]), { done: 1 });
    assert.strictEqual(mails().length, 2, 'an archived mail stays searchable');
    changes.length = 0;
    assert.deepStrictEqual(await acc.tidy(gid, 'trash', [free]), { done: 1 });
    assert.deepStrictEqual(mails().map((i) => i.id), [pi.id]);
    assert.deepStrictEqual(changes, [free.id], 'search by meaning told');
    assert.strictEqual(vault.search('montant type:mail').length, 0);
    assert.strictEqual([...new Vault(root).scan().items.values()].filter((i) => i.kind === 'mail').length, 1, 'gone from the cache too');
    acc.running.set(gid, {});
    await assert.rejects(() => acc.tidy(gid, 'trash', [pi]), /en cours de synchronisation/);
    acc.running.delete(gid);
    // remove
    acc.remove(gid);
    assert.strictEqual(vault.search('raspberry').length, 0);
    assert.ok(!fs.existsSync(path.join(dataDir(root), 'mail', gid + '.jsonl')));
    console.log('accounts OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  imap.close(); web.close();
}));
