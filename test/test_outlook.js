// Outlook through a fake Microsoft (login + Graph): device code sign-in, token rotation, paging,
// junk skipped, throttling, calendars, resume after interruption, new mail, revoked sign-in.
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
process.env.CORTEX_DATA_DIR = fs.mkdtempSync(path.join(scratch, 'msdata-'));

const CLIENT = '11111111-2222-3333-4444-555555555555';
let pending = 2; let rtN = 1; let revoked = false; let throttled = false; const seenPrefer = [];
const iso = (t) => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
let msgs = Array.from({ length: 230 }, (_, i) => ({
  id: 'AAMk' + i, subject: `Message ${i}`, receivedDateTime: iso(Date.parse('2026-11-29T12:00:00Z') - i * 3600e3),
  from: { emailAddress: { name: 'Expéditeur', address: `x${i}@ex.fr` } }, toRecipients: [{ emailAddress: { address: 'moi@outlook.fr' } }],
  body: { contentType: 'text', content: i === 0 ? 'Réservation confirmée pour Lisbonne le 12 décembre.' : `Texte ${i}` },
  parentFolderId: i === 5 || i === 6 ? 'JUNK' : 'INBOX', categories: [],
}));
msgs[0].receivedDateTime = msgs[1].receivedDateTime; // two mails in the same second at the newest edge
const json = (res, code, o, h = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
const srv = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    const f = Object.fromEntries(new URLSearchParams(body));
    if (u.pathname === '/consumers/oauth2/v2.0/devicecode') {
      if (f.client_id !== CLIENT) return json(res, 400, { error: 'unauthorized_client', error_description: 'AADSTS700016: Application not found' });
      assert.match(f.scope, /Mail\.Read/); assert.match(f.scope, /offline_access/);
      return json(res, 200, { device_code: 'dc1', user_code: 'ABCD-EFGH', verification_uri: 'https://www.microsoft.com/link', expires_in: 900, interval: 1 });
    }
    if (u.pathname === '/consumers/oauth2/v2.0/token') {
      if (f.grant_type.endsWith('device_code')) return pending-- > 0 ? json(res, 400, { error: 'authorization_pending' }) : json(res, 200, { access_token: 'at1', refresh_token: 'rt1', expires_in: 3600 });
      if (revoked || f.refresh_token !== 'rt' + rtN) return json(res, 400, { error: 'invalid_grant', error_description: 'AADSTS70008: expired' });
      rtN++;
      return json(res, 200, { access_token: 'at' + rtN, refresh_token: 'rt' + rtN, expires_in: 3600 });
    }
    if (!/^Bearer at\d+$/.test(req.headers.authorization || '')) return json(res, 401, { error: { message: 'bad token' } });
    const p = u.pathname.replace('/v1.0', '');
    if (p === '/me') return json(res, 200, { mail: 'moi@outlook.fr', displayName: 'Moi' });
    if (p === '/me/mailFolders/junkemail') return json(res, 200, { id: 'JUNK' });
    if (p === '/me/mailFolders/deleteditems') return json(res, 200, { id: 'DEL' });
    if (p === '/me/messages') {
      if (!throttled) { throttled = true; return json(res, 429, { error: { message: 'slow down' } }, { 'Retry-After': '1' }); }
      if (u.searchParams.get('$count')) return json(res, 200, { '@odata.count': msgs.length, value: [] });
      seenPrefer.push(req.headers.prefer);
      let list = [...msgs].sort((a, b) => b.receivedDateTime.localeCompare(a.receivedDateTime));
      const flt = u.searchParams.get('$filter');
      if (flt) { const [, op, v] = flt.match(/receivedDateTime (ge|le) (\S+)/); list = list.filter((m) => (op === 'ge' ? m.receivedDateTime >= v : m.receivedDateTime <= v)); }
      const skip = Number(u.searchParams.get('$skip') || 0); const top = Number(u.searchParams.get('$top'));
      const next = skip + top < list.length ? (() => { const n = new URL(u); n.searchParams.set('$skip', skip + top); return `http://127.0.0.1:${srv.address().port}${n.pathname}${n.search}`; })() : undefined;
      return json(res, 200, { value: list.slice(skip, skip + top), ...(next ? { '@odata.nextLink': next } : {}) });
    }
    if (p === '/me/calendars') return json(res, 200, { value: [{ id: 'c1', name: 'Calendrier' }, { id: 'c2', name: 'Anniversaires' }] });
    if (p === '/me/calendars/c1/calendarView') {
      assert.ok(u.searchParams.get('startDateTime') && u.searchParams.get('endDateTime'));
      assert.match(req.headers.prefer, /UTC/);
      if (!u.searchParams.get('page')) return json(res, 200, { value: [{ id: 'e1', iCalUId: 'u1', subject: 'Dentiste', start: { dateTime: '2026-12-03T13:00:00.0000000' }, end: { dateTime: '2026-12-03T13:30:00.0000000' }, isAllDay: false, location: { displayName: 'Lyon' } }], '@odata.nextLink': `http://127.0.0.1:${srv.address().port}/v1.0/me/calendars/c1/calendarView?page=2&startDateTime=x&endDateTime=y` });
      return json(res, 200, { value: [{ id: 'e2', subject: 'Réunion annulée', isCancelled: true, start: { dateTime: '2026-12-04T09:00:00' }, end: { dateTime: '2026-12-04T10:00:00' } }] });
    }
    if (p === '/me/calendars/c2/calendarView') return json(res, 200, { value: [{ id: 'e3', subject: 'Anniversaire de Marie', isAllDay: true, start: { dateTime: '2026-12-10T00:00:00.0000000' }, end: { dateTime: '2026-12-11T00:00:00.0000000' } }] });
    json(res, 404, { error: { message: 'not found ' + p } });
  });
});

srv.listen(0, '127.0.0.1', async () => {
  const base = `http://127.0.0.1:${srv.address().port}`;
  process.env.CORTEX_MS_LOGIN = base + '/consumers';
  process.env.CORTEX_MS_GRAPH = base + '/v1.0';
  const { Vault } = require(repo + '/lib/vault');
  const { Accounts } = require(repo + '/lib/accounts');
  const MS = require(repo + '/lib/microsoft');
  const secrets = require(repo + '/lib/secrets');
  const { dataDir } = require(repo + '/lib/items');
  const until = async (fn, ms = 30000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 50)); } };
  try {
    const root = fs.mkdtempSync(path.join(scratch, 'msv-'));
    const vault = new Vault(root).scan();
    const acc = new Accounts(vault);
    await assert.rejects(() => acc.startMicrosoft({ clientId: 'pas-un-id' }), /ressemble/);
    await assert.rejects(() => acc.startMicrosoft({ clientId: '99999999-2222-3333-4444-555555555555' }), /ID d'application inconnu/);
    const flow = await acc.startMicrosoft({ clientId: CLIENT, label: 'Hotmail' });
    assert.strictEqual(flow.userCode, 'ABCD-EFGH');
    assert.strictEqual(acc.flowStatus(flow.flowId).status, 'waiting');
    assert.strictEqual(acc.settings().msClientId, CLIENT, 'client id remembered');
    await until(() => acc.flowStatus(flow.flowId).status !== 'waiting');
    const st = acc.flowStatus(flow.flowId);
    assert.strictEqual(st.status, 'done', st.error); assert.strictEqual(st.user, 'moi@outlook.fr');
    const id = st.accountId;
    await until(() => !acc.running.has(id) && acc.list().find((a) => a.id === id)?.lastSync);
    const a = acc.list().find((x) => x.id === id);
    assert.strictEqual(a.error, null);
    assert.strictEqual(a.mails, 228, 'junk left out'); assert.strictEqual(a.events, 2, 'cancelled left out, both calendars');
    assert.ok(seenPrefer.every((h) => /body-content-type="text"/.test(h)), 'bodies asked as text');
    // the refresh token was rotated and the newest one saved, encrypted
    const raw = JSON.parse(fs.readFileSync(path.join(dataDir(root), 'accounts.json'), 'utf8')).find((x) => x.id === id);
    assert.ok(raw.secret.startsWith(process.platform === 'win32' ? 'dpapi:' : 'plain:'), 'encrypted by Windows (plain only off Windows)');
    assert.strictEqual(JSON.parse(await secrets.unprotect(raw.secret)).refresh, 'rt2');
    // search + agenda
    assert.strictEqual(vault.search('lisbonne type:mail').length, 1);
    const ev = [...vault.items.values()].filter((i) => i.kind === 'event');
    assert.ok(ev.some((e) => e.event.summary === 'Dentiste' && e.event.start === '2026-12-03T13:00:00.000Z'));
    assert.ok(ev.some((e) => e.event.summary === 'Anniversaire de Marie' && e.event.allDay));
    // new mails: one in the same second as the newest known, one later -> both, no duplicate
    msgs = [{ ...msgs[2], id: 'NEW1', subject: 'Nouveau 1', receivedDateTime: msgs[1].receivedDateTime }, { ...msgs[2], id: 'NEW2', subject: 'Nouveau 2', receivedDateTime: '2026-11-30T09:00:00Z' }, ...msgs];
    await acc.sync(id);
    assert.strictEqual(acc.list().find((x) => x.id === id).mails, 230);
    const lines = fs.readFileSync(path.join(dataDir(root), 'mail', id + '.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.strictEqual(new Set(lines.map((l) => l.uid)).size, lines.length, 'no duplicates');
    // an interrupted first sync resumes where it stopped
    const dir2 = fs.mkdtempSync(path.join(scratch, 'msr-'));
    const ctrl = new AbortController();
    await MS.syncOutlookMail({ dir: dir2, acct: { id: 'r1' }, token: 'at9', signal: ctrl.signal, onBatch: () => ctrl.abort() }).catch(() => {});
    const partial = fs.readFileSync(path.join(dir2, 'mail/r1.jsonl'), 'utf8').trim().split('\n').length;
    assert.ok(partial < 230, `stopped after a page (${partial})`);
    await MS.syncOutlookMail({ dir: dir2, acct: { id: 'r1' }, token: 'at9' });
    const all = fs.readFileSync(path.join(dir2, 'mail/r1.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.strictEqual(all.length, 230); assert.strictEqual(new Set(all.map((l) => l.uid)).size, 230);
    // sign-in revoked: a clear message, nothing lost
    revoked = true;
    await acc.sync(id);
    assert.match(acc.list().find((x) => x.id === id).error, /reconnecte/i);
    assert.strictEqual(vault.search('lisbonne type:mail').length, 1, 'cached mail still there');
    console.log(`outlook OK (partial first pass: ${partial})`);
  } catch (e) { console.error(e); process.exitCode = 1; }
  srv.close();
});
