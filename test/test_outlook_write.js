// Outlook, writing (always after the user's click on a card): a mail sent or left as a draft, an
// answer in its conversation, attachments, mails tidied, an event created, changed, deleted. All
// against a fake Microsoft (login + Graph). An account signed in before Cortex could write only
// reads until the user signs in again.
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
process.env.CORTEX_DATA_DIR = fs.mkdtempSync(path.join(scratch, 'mswdata-'));

const CLIENT = '11111111-2222-3333-4444-555555555555';
const scopes = []; const calls = [];
let n = 0; let forbidden = false;
const cancelled = new Set(); const occEdits = {}; // what was done to one time of a series
const inbox = [
  { id: 'G1', internetMessageId: '<d1@lycee.fr>', subject: 'Devoir de maths', receivedDateTime: '2026-12-02T10:00:00Z', from: { emailAddress: { name: 'M. Durand', address: 'prof@lycee.fr' } }, toRecipients: [{ emailAddress: { address: 'moi@outlook.fr' } }], body: { content: 'Pour lundi : exercices 4 à 7.' }, parentFolderId: 'INBOX', categories: [] },
  { id: 'G2', internetMessageId: '<pub@shop.fr>', subject: 'Promo', receivedDateTime: '2026-12-01T10:00:00Z', from: { emailAddress: { address: 'pub@shop.fr' } }, toRecipients: [{ emailAddress: { address: 'moi@outlook.fr' } }], body: { content: 'Soldes' }, parentFolderId: 'INBOX', categories: [] },
];
const events = [
  { id: 'E1', iCalUId: 'u1', type: 'singleInstance', subject: 'Dentiste', start: { dateTime: '2026-12-10T13:30:00.0000000' }, end: { dateTime: '2026-12-10T14:00:00.0000000' }, isAllDay: false, location: { displayName: 'Lyon' } },
  { id: 'E2', iCalUId: 'u2', type: 'seriesMaster', subject: 'Sport', start: { dateTime: '2026-12-08T17:00:00.0000000' }, end: { dateTime: '2026-12-08T18:00:00.0000000' }, isAllDay: false },
];
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
const srv = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname.startsWith('/consumers/')) {
      const f = Object.fromEntries(new URLSearchParams(body));
      if (f.scope) scopes.push(f.scope);
      if (u.pathname.endsWith('/devicecode')) return json(res, 200, { device_code: 'dc', user_code: 'ABCD-EFGH', verification_uri: 'https://www.microsoft.com/link', expires_in: 900, interval: 1 });
      return json(res, 200, { access_token: 'at', refresh_token: 'rt' + ++n, expires_in: 3600 });
    }
    const p = u.pathname.replace('/v1.0', '');
    const b = body ? JSON.parse(body) : null;
    if (req.method !== 'GET') { calls.push([req.method, p, b]); if (forbidden) return json(res, 403, { error: { message: 'Access is denied' } }); }
    const flt = u.searchParams.get('$filter') || '';
    if (p === '/me') return json(res, 200, { mail: 'moi@outlook.fr' });
    if (p.startsWith('/me/mailFolders/')) return json(res, 200, { id: p.split('/').pop().toUpperCase() });
    if (p === '/me/messages' && req.method === 'GET') {
      const byId = flt.match(/internetMessageId eq '(.*)'$/);
      if (byId) return json(res, 200, { value: inbox.filter((m) => m.internetMessageId === byId[1].replace(/''/g, "'")).map((m) => ({ id: m.id })) });
      return u.searchParams.get('$count') ? json(res, 200, { '@odata.count': inbox.length, value: [] }) : json(res, 200, { value: inbox });
    }
    if (p === '/me/messages' && req.method === 'POST') return json(res, 201, { id: 'D' + calls.length });
    if (/^\/me\/messages\/G\d\/createReply(All)?$/.test(p)) return json(res, 201, { id: 'R' + calls.length });
    if (/^\/me\/messages\/[^/]+\/move$/.test(p)) { const i = inbox.findIndex((m) => m.id === p.split('/')[3]); if (i >= 0) inbox.splice(i, 1); return json(res, 201, { id: 'moved' }); }
    if (/^\/me\/messages\/[^/]+(\/attachments|\/send)?$/.test(p)) return json(res, p.endsWith('/send') ? 202 : 200, {});
    if (p === '/me/calendars') return json(res, 200, { value: [{ id: 'c1', name: 'Calendrier' }] });
    // like Graph: a series is seen as its times, each with its own id (the master is never listed)
    if (p === '/me/calendars/c1/calendarView') return json(res, 200, { value: events.flatMap((e) => (e.type !== 'seriesMaster' ? [e] : [{ ...e, id: e.id + '_occ1', type: 'occurrence', seriesMasterId: e.id, ...occEdits[e.id + '_occ1'] }].filter((o) => !cancelled.has(o.id)))) });
    if (p === '/me/events' && req.method === 'GET') { const uid = (flt.match(/iCalUId eq '(.*)'$/) || [])[1]; return json(res, 200, { value: events.filter((e) => e.iCalUId === uid).map((e) => ({ id: e.id, type: e.type })) }); }
    if (p === '/me/events' && req.method === 'POST') { events.push({ id: 'E' + (events.length + 1), iCalUId: 'new', type: 'singleInstance', subject: b.subject, start: b.start, end: b.end, isAllDay: false, location: b.location }); return json(res, 201, { id: 'E3' }); }
    if (/^\/me\/events\/E\d_occ1$/.test(p)) { // one time: Graph makes it an exception, the series stays
      const oid = p.split('/').pop();
      if (cancelled.has(oid)) return json(res, 404, { error: { message: 'The specified object was not found in the store.' } });
      if (req.method === 'DELETE') { cancelled.add(oid); res.writeHead(204); return res.end(); }
      occEdits[oid] = { ...occEdits[oid], ...b }; return json(res, 200, { id: oid });
    }
    if (/^\/me\/events\/E\d$/.test(p)) {
      const e = events.find((x) => x.id === p.split('/').pop());
      if (req.method === 'DELETE') { events.splice(events.indexOf(e), 1); res.writeHead(204); return res.end(); }
      Object.assign(e, b); return json(res, 200, e);
    }
    json(res, 404, { error: { message: 'not found ' + req.method + ' ' + p } });
  });
});

srv.listen(0, '127.0.0.1', async () => {
  const base = `http://127.0.0.1:${srv.address().port}`;
  process.env.CORTEX_MS_LOGIN = base + '/consumers';
  process.env.CORTEX_MS_GRAPH = base + '/v1.0';
  const { Vault } = require(repo + '/lib/vault');
  const { Accounts } = require(repo + '/lib/accounts');
  const MS = require(repo + '/lib/microsoft');
  const { dataDir } = require(repo + '/lib/items');
  const { RECONNECT, RECURRING } = require(repo + '/lib/actions');
  const until = async (fn, ms = 30000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 50)); } };
  const made = () => calls.splice(0).map(([m, p]) => `${m} ${p}`);
  try {
    const root = fs.mkdtempSync(path.join(scratch, 'msw-'));
    const vault = new Vault(root).scan();
    // no DPAPI here (test_outlook covers it): a PowerShell call per renewed token would only slow this suite
    const secrets = require(repo + '/lib/secrets');
    const acc = new Accounts(vault, { deps: { secrets: { ...secrets, protect: async (s) => 'plain:' + Buffer.from(String(s)).toString('base64') } } });
    const signIn = async () => {
      const flow = await acc.startMicrosoft({ clientId: CLIENT, label: 'Hotmail' });
      await until(() => acc.flowStatus(flow.flowId).status !== 'waiting');
      assert.strictEqual(acc.flowStatus(flow.flowId).status, 'done', acc.flowStatus(flow.flowId).error);
      const id = acc.flowStatus(flow.flowId).accountId;
      await until(() => !acc.running.has(id) && acc.list().find((a) => a.id === id)?.lastSync);
      return id;
    };
    const id = await signIn();
    assert.match(scopes[0], /Mail\.ReadWrite Mail\.Send Calendars\.ReadWrite/, 'a new sign-in asks for the right to write');
    assert.strictEqual(acc.list()[0].write, true);
    const file = path.join(dataDir(root), 'accounts.json');

    // ---------- an account signed in before: read-only, until the user signs in again ----------
    fs.writeFileSync(file, JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8')).map(({ write, ...a }) => a)));
    assert.ok(!acc.list()[0].write);
    const letter = { to: ['prof@lycee.fr'], cc: [], subject: 'Question', body: 'Bonjour', reply: null, replyAll: false, files: [] };
    await assert.rejects(() => acc.mail(id, letter, { send: true }), (e) => e.message === RECONNECT);
    await assert.rejects(() => acc.tidy(id, 'trash', []), (e) => e.message === RECONNECT);
    await assert.rejects(() => acc.eventWrite(id, 'delete', { uid: 'u1' }), (e) => e.message === RECONNECT);
    assert.deepStrictEqual(made(), [], 'nothing was even tried');
    scopes.length = 0;
    await acc.sync(id);
    assert.ok(scopes.length && scopes.every((s) => /Mail\.Read Calendars\.Read$/.test(s)), 'its token is renewed with what it was granted');
    assert.strictEqual(await signIn(), id, 'signing in again renews the same account');
    assert.deepStrictEqual([acc.list().length, acc.list()[0].write], [1, true]);

    // ---------- a mail: a draft stays in the mailbox, a sent one leaves ----------
    assert.deepStrictEqual(await acc.mail(id, letter), { box: 'Brouillons', threaded: false });
    assert.deepStrictEqual(calls[0], ['POST', '/me/messages', { subject: 'Question', body: { contentType: 'text', content: 'Bonjour' }, toRecipients: [{ emailAddress: { address: 'prof@lycee.fr' } }], ccRecipients: [] }]);
    assert.deepStrictEqual(made(), ['POST /me/messages'], 'a draft is never sent');
    assert.deepStrictEqual(await acc.mail(id, letter, { send: true }), { sent: true });
    assert.match(made().join(' | '), /^POST \/me\/messages \| POST \/me\/messages\/D\d+\/send$/);
    // an answer is created from the mail it answers: same conversation, the original quoted by Outlook
    const reply = { ...letter, subject: 'Re: Devoir de maths', body: 'Merci !', cc: ['parent@famille.fr'], reply: { messageId: '<d1@lycee.fr>', from: 'M. Durand', date: '2026-12-02T10:00:00Z', text: 'Pour lundi' } };
    assert.deepStrictEqual(await MS.writeOutlookMail({ token: 'at', msg: reply, send: true }), { box: 'Brouillons', threaded: true });
    assert.deepStrictEqual(calls[0], ['POST', '/me/messages/G1/createReply', { comment: 'Merci !' }]);
    assert.deepStrictEqual(calls[1][2], { subject: 'Re: Devoir de maths', toRecipients: [{ emailAddress: { address: 'prof@lycee.fr' } }], ccRecipients: [{ emailAddress: { address: 'parent@famille.fr' } }] });
    assert.match(made().join(' | '), /^POST \/me\/messages\/G1\/createReply \| PATCH \/me\/messages\/(R\d+) \| POST \/me\/messages\/\1\/send$/);
    await MS.writeOutlookMail({ token: 'at', msg: { ...reply, replyAll: true }, send: false });
    assert.match(made().join(' | '), /^POST \/me\/messages\/G1\/createReplyAll \| PATCH \/me\/messages\/R\d+$/);
    // the answered mail is gone from the mailbox: a plain new mail
    assert.strictEqual((await MS.writeOutlookMail({ token: 'at', msg: { ...reply, reply: { ...reply.reply, messageId: '<plus-la@x.fr>' } }, send: false })).threaded, false);
    made();
    // attachments: read only when the mail is written, 3 MB at most each
    const pdf = path.join(scratch, 'Devis.pdf'); fs.writeFileSync(pdf, '%PDF-1.4 devis');
    await MS.writeOutlookMail({ token: 'at', msg: { ...letter, files: [{ name: 'Devis.pdf', size: 14, path: pdf }] }, send: true });
    assert.deepStrictEqual(calls[1][2], { '@odata.type': '#microsoft.graph.fileAttachment', name: 'Devis.pdf', contentBytes: Buffer.from('%PDF-1.4 devis').toString('base64') });
    assert.match(made().join(' | '), /^POST \/me\/messages \| POST \/me\/messages\/(D\d+)\/attachments \| POST \/me\/messages\/\1\/send$/);
    await assert.rejects(MS.writeOutlookMail({ token: 'at', msg: { ...letter, files: [{ name: 'Film.mp4', size: 4 * 1024 * 1024, path: pdf }] }, send: true }), /Film\.mp4.*dépasse 3 Mo/);
    assert.deepStrictEqual(made(), [], 'refused before anything is written');
    // an account that did not grant the right: a clear message
    forbidden = true;
    await assert.rejects(() => acc.mail(id, letter, { send: true }), /Autorisation manquante : reconnecte/);
    forbidden = false; made();

    // ---------- tidying: read, archive, deleted items (never a permanent delete) ----------
    const mails = () => [...vault.items.values()].filter((i) => i.kind === 'mail');
    const [devoir, promo] = [mails().find((i) => i.title === 'Devoir de maths'), mails().find((i) => i.title === 'Promo')];
    assert.strictEqual(devoir.mail.messageId, '<d1@lycee.fr>');
    assert.deepStrictEqual(await acc.tidy(id, 'read', [devoir, promo]), { done: 2 });
    assert.deepStrictEqual(calls.map((c) => c.slice(0, 3)), [['PATCH', '/me/messages/G1', { isRead: true }], ['PATCH', '/me/messages/G2', { isRead: true }]]);
    made();
    assert.strictEqual(mails().length, 2);
    assert.deepStrictEqual(await MS.tidyOutlook({ token: 'at', op: 'archive', messageIds: ['<inconnu@x.fr>'] }), { done: 0, messageIds: [] }, 'a mail gone meanwhile is skipped');
    assert.deepStrictEqual(await acc.tidy(id, 'trash', [promo]), { done: 1 });
    assert.deepStrictEqual(calls[0], ['POST', '/me/messages/G2/move', { destinationId: 'deleteditems' }]);
    assert.ok(!made().some((c) => c.startsWith('DELETE')));
    assert.deepStrictEqual(mails().map((i) => i.title), ['Devoir de maths'], 'out of Cortex too');
    assert.strictEqual([...new Vault(root).scan().items.values()].filter((i) => i.kind === 'mail').length, 1, 'and out of the cache');
    assert.deepStrictEqual(await acc.tidy(id, 'archive', [devoir]), { done: 1 });
    assert.deepStrictEqual(calls[0], ['POST', '/me/messages/G1/move', { destinationId: 'archive' }]);
    made();

    // ---------- the agenda ----------
    const agenda = () => [...vault.items.values()].filter((i) => i.kind === 'event').map((i) => i.event.summary).sort();
    const settled = () => until(() => !acc.running.has(id));
    await acc.eventWrite(id, 'create', { ev: { title: 'Conseil de classe', start: '2026-12-15T17:00:00.000Z', end: '2026-12-15T18:30:00.000Z', place: 'Salle 12', notes: '' } });
    assert.deepStrictEqual(calls[0], ['POST', '/me/events', { subject: 'Conseil de classe', start: { dateTime: '2026-12-15T17:00:00', timeZone: 'UTC' }, end: { dateTime: '2026-12-15T18:30:00', timeZone: 'UTC' }, location: { displayName: 'Salle 12' }, body: { contentType: 'text', content: '' } }]);
    await until(() => agenda().includes('Conseil de classe')); await settled(); made();
    assert.ok([...vault.items.values()].find((i) => i.kind === 'event' && i.event.summary === 'Sport').event.recurring, 'a series is marked as such');
    await acc.eventWrite(id, 'update', { uid: 'u1', changes: { title: 'Orthodontiste', start: '2026-12-11T09:00:00.000Z', end: '2026-12-11T09:30:00.000Z', place: undefined, notes: undefined } });
    assert.deepStrictEqual(calls[0], ['PATCH', '/me/events/E1', { subject: 'Orthodontiste', start: { dateTime: '2026-12-11T09:00:00', timeZone: 'UTC' }, end: { dateTime: '2026-12-11T09:30:00', timeZone: 'UTC' } }], 'only what changes');
    await until(() => agenda().includes('Orthodontiste')); await settled(); made();
    await assert.rejects(() => acc.eventWrite(id, 'update', { uid: 'u2', changes: { title: 'X' } }), (e) => e.message === RECURRING);
    await assert.rejects(() => acc.eventWrite(id, 'delete', { uid: 'u2' }), (e) => e.message === RECURRING);
    await assert.rejects(() => acc.eventWrite(id, 'delete', { uid: 'jamais' }), /Événement introuvable dans Outlook/);
    assert.deepStrictEqual(made(), [], 'a series, or an event that is gone: nothing is written');
    // one time of the series, by the id Outlook gave it: only this time changes or goes
    const sport = [...vault.items.values()].find((i) => i.kind === 'event' && i.event.summary === 'Sport');
    assert.strictEqual(sport.event.ref, 'E2_occ1', 'the time the user sees, by its own id');
    await acc.eventWrite(id, 'update', { uid: 'u2', ref: sport.event.ref, changes: { title: 'Sport (gymnase B)' } });
    assert.deepStrictEqual(calls[0], ['PATCH', '/me/events/E2_occ1', { subject: 'Sport (gymnase B)' }], 'this time only, never the series');
    await until(() => agenda().includes('Sport (gymnase B)')); await settled(); made();
    await acc.eventWrite(id, 'delete', { uid: 'u2', ref: 'E2_occ1' });
    assert.deepStrictEqual(made(), ['DELETE /me/events/E2_occ1']);
    await until(() => !agenda().includes('Sport (gymnase B)')); await settled();
    await assert.rejects(() => acc.eventWrite(id, 'delete', { uid: 'u2', ref: 'E2_occ1' }), /Événement introuvable dans Outlook/, 'already gone');
    made();
    assert.ok(events.some((e) => e.id === 'E2'), 'the series itself is never deleted');
    await acc.eventWrite(id, 'delete', { uid: 'u1' });
    assert.deepStrictEqual(made(), ['DELETE /me/events/E1']);
    await until(() => !agenda().includes('Orthodontiste')); await settled();
    assert.deepStrictEqual(agenda(), ['Conseil de classe']);
    console.log('outlook write OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  srv.close();
});
