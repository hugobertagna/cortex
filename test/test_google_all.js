// One Google sign-in for the mails, the calendars and the Drive: three accounts sharing it. The mails are read
// over IMAP with the token (XOAUTH2, against hoodiecrow), sent with it (SMTP OAuth2); a box already connected by
// an app password becomes the same account, its mails kept; « Reconnecter » on one brings all three back.
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const hoodiecrow = require('./env').hoodiecrow();
process.env.CORTEX_DATA_DIR = fs.mkdtempSync(path.join(scratch, 'gall-data-'));

const CLIENT = { installed: { client_id: '1234-abc.apps.googleusercontent.com', client_secret: 'SECRET-du-faux-client', redirect_uris: ['http://localhost'] } };
const ME = 'moi@gmail.com';
const ALL = 'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly https://mail.google.com/ https://www.googleapis.com/auth/userinfo.email';
let granted = ALL; // what the user left ticked on Google's page
let token = 'at1';
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
const google = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/token') {
      const f = Object.fromEntries(new URLSearchParams(body));
      if (f.grant_type === 'authorization_code') return json(res, 200, { access_token: token, refresh_token: 'rt1', expires_in: 3600, scope: granted });
      return json(res, 200, { access_token: token, expires_in: 3600 });
    }
    if (req.headers.authorization !== `Bearer ${token}`) return json(res, 401, { error: { message: 'Invalid Credentials' } });
    if (u.pathname === '/userinfo') return json(res, 200, { email: ME, email_verified: true });
    if (u.pathname === '/drive/v3/about') return json(res, 200, { user: { displayName: 'Moi', emailAddress: ME } });
    if (u.pathname.startsWith('/drive/v3/')) return json(res, 200, { files: [] });
    if (u.pathname === '/calendar/v3/users/me/calendarList') return json(res, 200, { items: [{ id: ME, summary: 'Mon agenda', primary: true, accessRole: 'owner' }] });
    if (u.pathname.startsWith('/calendar/v3/calendars/')) return json(res, 200, { items: [{ id: 'ev1', summary: 'Dentiste', start: { dateTime: new Date(Date.now() + 864e5).toISOString() }, end: { dateTime: new Date(Date.now() + 864e5 + 36e5).toISOString() } }] });
    json(res, 404, { error: { message: 'not found ' + u.pathname } });
  });
});
const msg = (subject, d) => ({ raw: `From: Marie <marie@example.com>\r\nTo: ${ME}\r\nSubject: ${subject}\r\nDate: ${new Date(d).toUTCString()}\r\nMessage-ID: <${subject}@ex>\r\n\r\nBonjour`, internaldate: d });
const imapServer = () => new Promise((resolve) => {
  const server = hoodiecrow({
    plugins: ['SPECIAL-USE', 'X-GM-EXT-1', 'ID', 'UIDPLUS', 'SASL-IR', 'XOAUTH2'],
    users: { [ME]: { password: 'motdepasseapp', xoauth2: { accessToken: 'at1' } } },
    storage: { INBOX: { messages: [] }, '': { separator: '/', folders: { '[Gmail]': { flags: ['\\Noselect'], folders: { 'All Mail': { 'special-use': '\\All', messages: [msg('Ancien', '2026-11-02T09:00:00Z'), msg('Nouveau', '2026-12-01T09:00:00Z')] } } } } } },
  });
  server.listen(0, '127.0.0.1', () => resolve(server));
});

google.listen(0, '127.0.0.1', async () => {
  const fake = `http://127.0.0.1:${google.address().port}`;
  Object.assign(process.env, { CORTEX_GOOGLE_LOGIN: fake + '/auth', CORTEX_GOOGLE_TOKEN: fake + '/token', CORTEX_GOOGLE_API: fake + '/drive/v3', CORTEX_GOOGLE_CALENDAR: fake + '/calendar/v3', CORTEX_GOOGLE_USERINFO: fake + '/userinfo' });
  const { Vault } = require(repo + '/lib/vault');
  const { Accounts } = require(repo + '/lib/accounts');
  const G = require(repo + '/lib/google');
  const realMail = require(repo + '/lib/mail');
  const until = async (fn, ms = 30000) => { const t = Date.now(); while (!(await fn())) { if (Date.now() - t > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 50)); } };
  const browser = (flowUrl) => { const u = new URL(flowUrl); return fetch(`${u.searchParams.get('redirect_uri')}/?${new URLSearchParams({ code: 'code-ok', state: u.searchParams.get('state') })}`); };
  const imap = await imapServer();
  const here = (acct) => ({ ...acct, host: '127.0.0.1', port: imap.address().port, secure: false }); // the fake Gmail
  const sent = [];
  try {
    const root = fs.mkdtempSync(path.join(scratch, 'gall-vault-'));
    const vault = new Vault(root).scan();
    const acc = new Accounts(vault, { deps: {
      mail: { ...realMail, testMail: (o) => realMail.testMail({ ...o, acct: here(o.acct) }), syncMail: (o) => realMail.syncMail({ ...o, acct: here(o.acct) }) },
      outbox: { ...require(repo + '/lib/outbox'), sendSmtp: async ({ acct, password, msg: m }) => { sent.push({ user: acct.user, password, to: m.to }); return { messageId: 'x' }; } },
    } });

    // a box already here, by its app password: the sign-in takes it over, its mails kept
    const old = await acc.add({ type: 'gmail', label: 'Gmail perso', user: ME, password: 'motdepasseapp' });
    await until(() => !acc.running.has(old.id) && acc.list().find((a) => a.id === old.id)?.lastSync);
    assert.strictEqual(acc.list().find((a) => a.id === old.id).mails, 2);
    assert.strictEqual(acc.list().find((a) => a.id === old.id).renewable, 'password');

    // ---------- one sign-in: mails + calendar + Drive ----------
    assert.strictEqual(G.scopeFor(['mail', 'calendar', 'drive']).split(' ').sort().join(' '), ALL.split(' ').sort().join(' '));
    const flow = await acc.startGoogle({ client: JSON.stringify(CLIENT), what: 'all' });
    assert.strictEqual(new URL(flow.url).searchParams.get('scope'), G.scopeFor(['mail', 'calendar', 'drive']));
    await browser(flow.url);
    await until(() => acc.flowStatus(flow.flowId).status !== 'waiting');
    const st = acc.flowStatus(flow.flowId);
    assert.strictEqual(st.status, 'done', st.error);
    assert.strictEqual(st.user, ME);
    assert.strictEqual(st.accountIds.length, 3);
    await until(() => st.accountIds.every((id) => !acc.running.has(id) && acc.list().find((a) => a.id === id)?.lastSync));
    const list = acc.list();
    const gm = list.find((a) => a.type === 'gmail');
    assert.strictEqual(list.filter((a) => a.type === 'gmail').length, 1, 'the box by its app password is the same account');
    assert.deepStrictEqual([gm.id, gm.label, gm.typeLabel, gm.error, gm.mails, gm.relogin, gm.renewable, gm.write], [old.id, 'Gmail perso', 'Gmail (connexion Google)', null, 2, false, undefined, true]);
    assert.deepStrictEqual(list.filter((a) => a.type !== 'gmail').map((a) => [a.type, a.user, a.relogin, a.error]).sort(), [['gcal', ME, false, null], ['google', ME, false, null]]);
    assert.strictEqual(list.find((a) => a.type === 'gcal').events, 1);
    const stored = fs.readFileSync(path.join(require(repo + '/lib/items').dataDir(root), 'accounts.json'), 'utf8');
    assert.ok(!stored.includes('rt1') && !stored.includes('SECRET') && !stored.includes('motdepasseapp'), 'nothing in clear');

    // sending: with the token, never the app password
    await acc.mail(gm.id, { to: ['marie@example.com'], subject: 'Coucou', text: 'Salut' }, { send: true });
    assert.deepStrictEqual(sent, [{ user: ME, password: { accessToken: 'at1' }, to: ['marie@example.com'] }]);

    // ---------- the token Gmail refuses: « Reconnecter », once, for the three ----------
    token = 'at2'; acc.gtok.clear(); // the fake Gmail still knows at1 only
    await acc.sync(gm.id);
    const broken = acc.list().find((a) => a.id === gm.id);
    assert.deepStrictEqual([broken.relogin, /Reconnecte/.test(broken.error)], [true, true]);
    token = 'at1';
    const again = await acc.startGoogle({ account: gm.id });
    assert.strictEqual(new URL(again.url).searchParams.get('scope'), G.scopeFor(['mail', 'calendar', 'drive']), 'the three parts of that address, in one sign-in');
    await browser(again.url);
    await until(() => acc.flowStatus(again.flowId).status !== 'waiting');
    assert.strictEqual(acc.flowStatus(again.flowId).accountId, gm.id);
    await until(() => !acc.running.has(gm.id) && acc.list().find((a) => a.id === gm.id).relogin === false);
    assert.strictEqual(acc.list().length, 3);

    // ---------- the mail box left unticked on Google's page: the others only ----------
    granted = ALL.replace(' https://mail.google.com/', '');
    const root2 = fs.mkdtempSync(path.join(scratch, 'gall-vault2-'));
    const acc2 = new Accounts(new Vault(root2).scan());
    const f2 = await acc2.startGoogle({ client: JSON.stringify(CLIENT), what: ['mail', 'calendar'] });
    assert.strictEqual(new URL(f2.url).searchParams.get('scope'), G.scopeFor(['mail', 'calendar']));
    await browser(f2.url);
    await until(() => acc2.flowStatus(f2.flowId).status !== 'waiting');
    assert.strictEqual(acc2.flowStatus(f2.flowId).status, 'done', acc2.flowStatus(f2.flowId).error);
    assert.deepStrictEqual(acc2.list().map((a) => [a.type, a.user]), [['gcal', ME]], 'no mailbox without its right');

    // ---------- « Mettre à jour » on a box by its app password: its agenda and Drive added, one sign-in ----------
    granted = ALL;
    const root3 = fs.mkdtempSync(path.join(scratch, 'gall-vault3-'));
    const acc3 = new Accounts(new Vault(root3).scan(), { deps: { mail: { ...realMail, testMail: (o) => realMail.testMail({ ...o, acct: here(o.acct) }), syncMail: (o) => realMail.syncMail({ ...o, acct: here(o.acct) }) } } });
    const box = await acc3.add({ type: 'gmail', label: 'Ma boîte', user: ME, password: 'motdepasseapp' });
    await until(() => !acc3.running.has(box.id) && acc3.list().find((a) => a.id === box.id)?.lastSync);
    const up = await acc3.startGoogle({ client: JSON.stringify(CLIENT), account: box.id, what: 'calendar,drive' });
    assert.strictEqual(new URL(up.url).searchParams.get('scope'), G.scopeFor(['mail', 'calendar', 'drive']), 'the box, and what was ticked');
    await browser(up.url);
    await until(() => acc3.flowStatus(up.flowId).status !== 'waiting');
    assert.strictEqual(acc3.flowStatus(up.flowId).status, 'done', acc3.flowStatus(up.flowId).error);
    assert.deepStrictEqual(acc3.list().map((a) => [a.type, a.label]).sort(), [['gcal', 'Google Agenda'], ['gmail', 'Ma boîte'], ['google', 'Google Drive']]);
    assert.strictEqual(acc3.list().find((a) => a.id === box.id).typeLabel, 'Gmail (connexion Google)');

    // ---------- accounts removed by hand on the server, once its secrets are open ----------
    const drive3 = acc3.list().find((a) => a.type === 'google').id;
    fs.writeFileSync(path.join(require(repo + '/lib/items').dataDir(root3), 'remove-pending.json'), JSON.stringify([drive3, 'inconnu']));
    assert.deepStrictEqual(await acc3.removePending(), [drive3]);
    assert.deepStrictEqual(acc3.list().map((a) => a.type).sort(), ['gcal', 'gmail']);
    assert.ok(!fs.existsSync(path.join(require(repo + '/lib/items').dataDir(root3), 'remove-pending.json')), 'done once');
    assert.deepStrictEqual(await acc3.removePending(), []);
    console.log('google all: OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  google.close(); google.closeAllConnections?.();
  imap.close();
  process.exit(process.exitCode || 0);
});
