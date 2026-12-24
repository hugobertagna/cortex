// Google Agenda through a fake Google (sign-in page, token, Calendar API): the sign-in with the calendar
// rights only, the events of every calendar read through the API (all-day, recurring, cancelled, two pages),
// an event created, moved or deleted when the user validates a card, a shared calendar left alone, the
// Calendar API not enabled, a right left unticked, and the routes of the server. Never the real Google.
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
process.env.CORTEX_DATA_DIR = fs.mkdtempSync(path.join(scratch, 'gcal-data-'));

const CLIENT = { installed: { client_id: '1234-abc.apps.googleusercontent.com', client_secret: 'SECRET-du-faux-client', redirect_uris: ['http://localhost'] } };
const ME = 'moi@gmail.com';
const CLUB = 'club123@group.calendar.google.com';
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const at = (n, h) => `${day(n)}T${h}:00+01:00`;
const CALS = [
  { id: ME, summary: 'Mon agenda', primary: true, accessRole: 'owner' },
  { id: CLUB, summary: 'Calendrier du club', summaryOverride: 'Club de basket', accessRole: 'reader' },
  { id: 'cache@group.calendar.google.com', summary: 'Masqué', accessRole: 'owner', hidden: true },
];
// the events Google holds, per calendar: changed by the fake when Cortex writes
const EVENTS = {
  [ME]: [
    { id: 'match001', summary: 'Match U20 à Gap', location: 'Gymnase', description: 'Championnat', start: { dateTime: at(5, '18:00'), timeZone: 'Europe/Paris' }, end: { dateTime: at(5, '20:00'), timeZone: 'Europe/Paris' } },
    { id: 'jour0001', summary: 'Tournoi', start: { date: day(9) }, end: { date: day(10) } },
    { id: 'serie001_20270105T180000Z', recurringEventId: 'serie001', summary: 'Entraînement', start: { dateTime: at(7, '19:00') }, end: { dateTime: at(7, '20:30') } },
    { id: 'annule01', status: 'cancelled' },
    { id: 'page2001', summary: 'Sur la deuxième page', start: { dateTime: at(12, '10:00') }, end: { dateTime: at(12, '11:00') } },
  ],
  [CLUB]: [{ id: 'club0001', summary: 'Assemblée du club', start: { dateTime: at(15, '19:00') }, end: { dateTime: at(15, '21:00') } }],
};
const seen = { scopes: [], writes: [], lists: 0, challenge: '', redirect: '' };
let mode = 'ok'; // 'off': the Calendar API is not enabled; 'scope': a right was left unticked; 'revoked': the access ended
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
const google = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/token') {
      const f = Object.fromEntries(new URLSearchParams(body));
      if (f.grant_type === 'authorization_code') return f.code === 'code-ok' ? json(res, 200, { access_token: 'at1', refresh_token: 'rt1', expires_in: 3600 }) : json(res, 400, { error: 'invalid_grant' });
      return mode === 'revoked' ? json(res, 400, { error: 'invalid_grant' }) : json(res, 200, { access_token: 'at2', expires_in: 3600 });
    }
    if (!/^Bearer at\d$/.test(req.headers.authorization || '')) return json(res, 401, { error: { message: 'Invalid Credentials' } });
    if (!u.pathname.startsWith('/calendar/v3/')) return json(res, 403, { error: { status: 'PERMISSION_DENIED', message: 'Request had insufficient authentication scopes.' } }); // the Drive is not part of this sign-in
    if (mode === 'off') return json(res, 403, { error: { message: 'Google Calendar API has not been used in project 1234 before or it is disabled.', errors: [{ reason: 'accessNotConfigured' }] } });
    if (mode === 'scope') return json(res, 403, { error: { message: 'Request had insufficient authentication scopes.', status: 'PERMISSION_DENIED', errors: [{ reason: 'insufficientPermissions' }] } });
    const p = decodeURIComponent(u.pathname.replace('/calendar/v3', ''));
    if (p === '/users/me/calendarList') return json(res, 200, { items: CALS });
    let m = /^\/calendars\/([^/]+)\/events$/.exec(p);
    if (m && req.method === 'GET') {
      seen.lists++;
      assert.strictEqual(u.searchParams.get('singleEvents'), 'true');
      assert.ok(Date.parse(u.searchParams.get('timeMin')) < Date.now() && Date.parse(u.searchParams.get('timeMax')) > Date.now());
      const all = EVENTS[m[1]] || [];
      if (m[1] !== ME) return json(res, 200, { items: all });
      return u.searchParams.get('pageToken') ? json(res, 200, { items: all.slice(4) }) : json(res, 200, { items: all.slice(0, 4), nextPageToken: 'p2' });
    }
    if (m && req.method === 'POST') {
      const ev = JSON.parse(body);
      seen.writes.push(['POST', m[1], ev]);
      if (m[1] === CLUB) return json(res, 403, { error: { message: 'Forbidden', errors: [{ reason: 'forbidden' }] } });
      const made = { id: 'neuf' + (EVENTS[m[1]].length + 1), ...ev };
      EVENTS[m[1]].push(made);
      return json(res, 200, made);
    }
    m = /^\/calendars\/([^/]+)\/events\/([^/]+)$/.exec(p);
    if (m && req.method === 'GET') {
      const e = (EVENTS[m[1]] || []).find((x) => x.id === m[2]);
      return e ? json(res, 200, { ...e, etag: '"1"', attendees: [{ email: 'coach@ex.fr' }] }) : json(res, 404, { error: { message: 'Not Found' } });
    }
    if (m && (req.method === 'PUT' || req.method === 'DELETE')) {
      const list = EVENTS[m[1]] || [];
      const i = list.findIndex((e) => e.id === m[2]);
      seen.writes.push([req.method, m[1], m[2], body ? JSON.parse(body) : null]);
      if (m[1] === CLUB) return json(res, 403, { error: { message: 'Forbidden', errors: [{ reason: 'forbidden' }] } });
      if (i < 0) return json(res, 404, { error: { message: 'Not Found' } });
      if (req.method === 'DELETE') { list.splice(i, 1); res.writeHead(204); return res.end(); }
      const { etag, attendees, ...whole } = JSON.parse(body); // the whole event comes back, with what Cortex did not touch
      assert.deepStrictEqual(attendees, [{ email: 'coach@ex.fr' }], 'the guests are given back as they were');
      list[i] = whole;
      return json(res, 200, list[i]);
    }
    json(res, 404, { error: { message: 'not found ' + p } });
  });
});

google.listen(0, '127.0.0.1', async () => {
  const fake = `http://127.0.0.1:${google.address().port}`;
  process.env.CORTEX_GOOGLE_LOGIN = fake + '/auth';
  process.env.CORTEX_GOOGLE_TOKEN = fake + '/token';
  process.env.CORTEX_GOOGLE_API = fake + '/drive/v3';
  process.env.CORTEX_GOOGLE_CALENDAR = fake + '/calendar/v3';
  const { Vault } = require(repo + '/lib/vault');
  const { Accounts } = require(repo + '/lib/accounts');
  const G = require(repo + '/lib/google');
  const actionsLib = require(repo + '/lib/actions');
  const { dataDir } = require(repo + '/lib/items');
  const until = async (fn, ms = 30000) => { const t = Date.now(); while (!(await fn())) { if (Date.now() - t > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 50)); } };
  const browser = (flowUrl) => { // what the user's browser does once they said yes on Google's page
    const u = new URL(flowUrl);
    seen.scopes.push(u.searchParams.get('scope'));
    return fetch(`${u.searchParams.get('redirect_uri')}/?${new URLSearchParams({ code: 'code-ok', state: u.searchParams.get('state') })}`);
  };
  let srv = null;
  try {
    const root = fs.mkdtempSync(path.join(scratch, 'gcal-vault-'));
    fs.writeFileSync(path.join(root, 'Note.md'), '# Note\n');
    const vault = new Vault(root).scan();
    const acc = new Accounts(vault);
    const dir = dataDir(root);

    // ---------- the sign-in: the calendar rights, nothing of the Drive ----------
    await assert.rejects(() => acc.startGoogle({ what: 'calendar' }), /Choisis le fichier/);
    await assert.rejects(() => acc.add({ type: 'gcal', label: 'x' }), /page de Google/);
    const flow = await acc.startGoogle({ client: JSON.stringify(CLIENT), what: 'calendar' });
    assert.strictEqual(new URL(flow.url).searchParams.get('scope'), G.SCOPE_CALENDAR);
    assert.ok(!G.SCOPE_CALENDAR.includes('drive') && /calendar\.events( |$)/.test(G.SCOPE_CALENDAR), 'the events of the calendars, nothing else');
    await browser(flow.url);
    await until(() => acc.flowStatus(flow.flowId).status !== 'waiting');
    const st = acc.flowStatus(flow.flowId);
    assert.strictEqual(st.status, 'done', st.error);
    assert.strictEqual(st.user, ME, 'who signed in: the address of the main calendar');
    const id = st.accountId;
    await until(() => !acc.running.has(id) && acc.list().find((a) => a.id === id)?.lastSync);
    let a = acc.list().find((x) => x.id === id);
    assert.deepStrictEqual([a.type, a.typeLabel, a.label, a.user, a.error, a.write, a.events], ['gcal', 'Google Agenda', 'Google Agenda', ME, null, true, 5]);
    assert.deepStrictEqual(a.calendars, [{ id: ME, name: 'Mon agenda', primary: true, write: true }, { id: CLUB, name: 'Club de basket', primary: false, write: false }], 'a hidden calendar is left out');
    assert.ok(!JSON.stringify(a).includes('SECRET') && !fs.readFileSync(path.join(dir, 'accounts.json'), 'utf8').includes('SECRET'), 'the secret is neither shown nor kept in clear');

    // ---------- the events: every calendar, all-day, recurring, cancelled, two pages ----------
    const events = () => [...vault.items.values()].filter((i) => i.kind === 'event');
    assert.deepStrictEqual(events().map((i) => i.title).sort(), ['Assemblée du club', 'Entraînement', 'Match U20 à Gap', 'Sur la deuxième page', 'Tournoi']);
    const match = () => events().find((i) => i.title.startsWith('Match U20'));
    assert.match(match().id, /^Agenda\/Mon agenda\//);
    assert.deepStrictEqual([match().event.uid, match().event.start, match().event.allDay, match().event.recurring, match().event.location], [`match001@${ME}`, new Date(at(5, '18:00')).toISOString(), false, false, 'Gymnase']);
    const tournoi = events().find((i) => i.title === 'Tournoi');
    assert.deepStrictEqual([tournoi.event.allDay, tournoi.event.start], [true, new Date(day(9) + 'T00:00:00').toISOString()]);
    assert.strictEqual(events().find((i) => i.title === 'Entraînement').event.recurring, true);
    assert.match(events().find((i) => i.title === 'Assemblée du club').id, /^Agenda\/Club de basket\//);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'calendar', id + '.json'), 'utf8')).events.length, 5, 'kept with the local data, like the other calendars');
    assert.deepStrictEqual(fs.readdirSync(root).filter((n) => !n.startsWith('.') && n !== '_brain'), ['Note.md'], 'nothing written in the notes folder');
    assert.deepStrictEqual(G.splitUid(`abc_2027@x@group.calendar.google.com`), { eventId: 'abc_2027', calendarId: 'x@group.calendar.google.com' });
    assert.throws(() => G.splitUid('sans-agenda'), /inconnu/);

    // ---------- what a card of the assistant may do ----------
    const ctx = () => ({ vault, accounts: acc.list() });
    const card = async (o) => actionsLib.resolveAction(actionsLib.cleanAction(o), ctx());
    const move = await card({ type: 'event_update', event: match().id, start: at(6, '20:30') });
    assert.deepStrictEqual([move.blocked, move.accountId, move.uid], [null, id, `match001@${ME}`]);
    assert.strictEqual(new Date(move.end) - new Date(move.start), 2 * 36e5, 'moved: the match keeps its length');
    assert.match((await card({ type: 'event_update', event: events().find((i) => i.title === 'Assemblée du club').id, title: 'x' })).blocked, /lecture seule pour toi/);
    // a time of a series: Google names it by its own id, so only this time changes
    const once = await card({ type: 'event_update', event: events().find((i) => i.title === 'Entraînement').id, title: 'Entraînement (gymnase B)' });
    assert.deepStrictEqual([once.blocked, once.uid, once.current.recurring], [null, `serie001_20270105T180000Z@${ME}`, true]);
    await acc.eventWrite(id, 'update', { uid: once.uid, changes: { title: once.title } });
    const onceW = seen.writes.pop();
    assert.deepStrictEqual([onceW[0], onceW[1], onceW[2], onceW[3].summary, onceW[3].recurringEventId], ['PUT', ME, 'serie001_20270105T180000Z', 'Entraînement (gymnase B)', 'serie001'], 'the time itself, still part of its series');
    await until(() => !acc.running.has(id));
    const fresh = await card({ type: 'event', title: 'Match amical', start: at(20, '15:00') });
    assert.deepStrictEqual(fresh.targets, [{ id, calendarId: ME, calendar: 'Mon agenda', label: 'Google Agenda' }], 'a new event may go to the Google calendar');

    // ---------- moved, created, deleted at Google; then read again ----------
    await acc.eventWrite(id, 'update', { uid: move.uid, changes: { start: move.start, end: move.end, place: 'Palais des sports' } });
    const put = seen.writes.pop();
    assert.deepStrictEqual([put[0], put[1], put[2]], ['PUT', ME, 'match001']);
    assert.deepStrictEqual([put[3].start, put[3].end, put[3].location, put[3].summary, put[3].description],
      [{ dateTime: new Date(at(6, '20:30')).toISOString(), timeZone: 'Europe/Paris' }, { dateTime: new Date(at(6, '22:30')).toISOString(), timeZone: 'Europe/Paris' }, 'Palais des sports', 'Match U20 à Gap', 'Championnat'], 'only what the card changes, the rest as Google had it');
    await until(() => !acc.running.has(id) && match().event.location === 'Palais des sports');
    assert.strictEqual(match().event.start, new Date(at(6, '20:30')).toISOString(), 'the new time is what Cortex shows');
    // an all-day event given a time: the date is taken away
    await acc.eventWrite(id, 'update', { uid: tournoi.event.uid, changes: { start: at(9, '09:00'), end: at(9, '17:00') } });
    assert.deepStrictEqual(EVENTS[ME].find((e) => e.id === 'jour0001').start, { dateTime: new Date(at(9, '09:00')).toISOString() });
    await acc.eventWrite(id, 'create', { ev: { title: 'Match amical', start: new Date(at(20, '15:00')).toISOString(), end: new Date(at(20, '17:00')).toISOString(), place: '', notes: 'Horaire FFBB', calendar: 'Club de basket' }, calendarId: CLUB });
    const made = seen.writes.pop();
    assert.deepStrictEqual([made[0], made[1], made[2].summary, made[2].description, made[2].start], ['POST', ME, 'Match amical', 'Horaire FFBB', { dateTime: new Date(at(20, '15:00')).toISOString() }], 'a calendar the user cannot write to is never the target');
    await acc.eventWrite(id, 'delete', { uid: `page2001@${ME}` });
    assert.deepStrictEqual(seen.writes.pop(), ['DELETE', ME, 'page2001', null]);
    await until(() => !acc.running.has(id));
    await acc.sync(id);
    assert.deepStrictEqual(events().map((i) => i.title).sort(), ['Assemblée du club', 'Entraînement (gymnase B)', 'Match U20 à Gap', 'Match amical', 'Tournoi']);
    await assert.rejects(() => acc.eventWrite(id, 'delete', { uid: `parti999@${ME}` }), /introuvable dans Google Agenda/);
    await assert.rejects(() => acc.eventWrite(id, 'update', { uid: `club0001@${CLUB}`, changes: { title: 'x' } }), /lecture seule pour toi/);
    assert.strictEqual(acc.list().find((x) => x.id === id).relogin, false, 'a refusal on one calendar is not an access that ended');

    // ---------- what can go wrong at Google ----------
    mode = 'off';
    await acc.sync(id);
    assert.match(acc.list().find((x) => x.id === id).error, /Google Calendar API.*Activer/);
    assert.strictEqual(acc.list().find((x) => x.id === id).relogin, false, 'signing in again would not help');
    assert.strictEqual(events().length, 5, 'the events already known stay');
    mode = 'scope'; // the box of the calendar left unticked on Google's page
    await assert.rejects(() => acc.eventWrite(id, 'update', { uid: `match001@${ME}`, changes: { title: 'x' } }), /laisse cochées les cases/);
    assert.strictEqual(acc.list().find((x) => x.id === id).relogin, true, '« Reconnecter » is offered');
    mode = 'ok';
    // signing in again: the same account, with the client kept with it
    const again = await acc.startGoogle({ account: id });
    assert.strictEqual(new URL(again.url).searchParams.get('scope'), G.SCOPE_CALENDAR, 'the same rights as the first time');
    await browser(again.url);
    await until(() => acc.flowStatus(again.flowId).status !== 'waiting');
    assert.strictEqual(acc.flowStatus(again.flowId).accountId, id);
    await until(() => !acc.running.has(id) && acc.list().find((x) => x.id === id).relogin === false);
    assert.strictEqual(acc.list().filter((x) => x.type === 'gcal').length, 1);
    mode = 'revoked'; acc.gtok.clear();
    await acc.sync(id);
    assert.deepStrictEqual([acc.list().find((x) => x.id === id).relogin, /Reconnecter/.test(acc.list().find((x) => x.id === id).error)], [true, true]);
    mode = 'ok';
    // a Drive connected later reuses the client, and is another account with its own rights
    const drive = await acc.startGoogle({});
    assert.strictEqual(new URL(drive.url).searchParams.get('scope'), G.SCOPE, 'the Drive sign-in never asks for the calendar');
    acc.cancelFlow(drive.flowId);
    await acc.sync(id); // read again: the connection is fine
    assert.strictEqual(acc.list().find((x) => x.id === id).relogin, false);

    // ---------- the same calendar by its iCal link too: shown once, through the connection ----------
    const { parseIcs } = require(repo + '/lib/calendar');
    const { googleIcsCalendar, eventsBetween } = require(repo + '/lib/items');
    const LINK = 'https://calendar.google.com/calendar/ical/moi%40gmail.com/private-0123abcd/basic.ics';
    assert.strictEqual(googleIcsCalendar(LINK), ME);
    assert.strictEqual(googleIcsCalendar('webcal://calendar.google.com/calendar/ical/fr.french%23holiday%40group.v.calendar.google.com/public/basic.ics'), 'fr.french#holiday@group.v.calendar.google.com');
    for (const other of ['https://outlook.live.com/owa/calendar/x/y/calendar.ics', 'https://calendar.google.com/calendar/embed?src=moi%40gmail.com', 'pas une adresse', '']) assert.strictEqual(googleIcsCalendar(other), null, other);
    const icsStamp = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const ICS = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:match001@google.com', 'DTSTART:' + icsStamp(at(6, '20:30')), 'DTEND:' + icsStamp(at(6, '22:30')), 'SUMMARY:Match U20 à Gap', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
    acc.deps.calendar = { ...acc.deps.calendar, syncIcs: async ({ label }) => parseIcs(ICS, label) };
    const viaLink = await acc.add({ type: 'ics', label: 'Google (lien)', url: LINK });
    await until(() => !acc.running.has(viaLink.id) && acc.list().find((x) => x.id === viaLink.id)?.lastSync);
    const twice = acc.list().find((x) => x.id === viaLink.id);
    assert.deepStrictEqual([twice.shownBy, twice.events], ['Google Agenda', 1], 'counted, and shown through the connection');
    assert.ok(!events().some((i) => i.source === viaLink.id), 'no event of the link in Cortex');
    assert.strictEqual(eventsBetween(vault, day(0), day(30)).filter((e) => e.title === 'Match U20 à Gap').length, 1, 'the match once');
    const stored = fs.readFileSync(path.join(dir, 'accounts.json'), 'utf8');
    assert.ok(JSON.parse(stored).find((x) => x.id === viaLink.id).googleCalendar === ME && !stored.includes('private-0123abcd'), 'which calendar it reads, never its private key in clear');
    assert.ok(fs.existsSync(path.join(dir, 'calendar', viaLink.id + '.json')), 'its events are kept, for when the connection goes');
    // the connection's access ends (« Reconnecter »): the link shows again, until the connection is back
    mode = 'revoked'; acc.gtok.clear();
    await acc.sync(id);
    assert.ok(events().some((i) => i.source === viaLink.id) && acc.list().find((x) => x.id === viaLink.id).shownBy === undefined, 'the access ended: the link shows again');
    const matches = () => events().filter((i) => i.title === 'Match U20 à Gap').map((i) => i.source);
    assert.deepStrictEqual(matches(), [viaLink.id], '...and the connection\'s copy of that calendar waits: never twice');
    assert.ok(events().some((i) => i.source === id && i.title === 'Assemblée du club'), 'a calendar the link does not read stays');
    assert.deepStrictEqual([...new Vault(root).scan().items.values()].filter((i) => i.title === 'Match U20 à Gap').map((i) => i.source), [viaLink.id], 'the same from the caches');
    mode = 'ok';
    await acc.sync(id);
    assert.ok(!events().some((i) => i.source === viaLink.id) && acc.list().find((x) => x.id === viaLink.id).shownBy === 'Google Agenda', 'back: shown once');
    assert.deepStrictEqual(matches(), [id], 'by the connection again');
    const { icsShownByGoogle } = require(repo + '/lib/items');
    const hidden = (more, cal = {}, now = 2000) => icsShownByGoogle([{ id: 'g', type: 'gcal', lastSync: 1000, calendars: [{ id: 'Club@group.calendar.google.com', ...cal }], ...more }, { id: 'l', type: 'ics', googleCalendar: 'club@group.calendar.google.com' }], now).has('l');
    assert.deepStrictEqual([hidden({}), hidden({ relogin: true }), hidden({ error: 'réseau' }), hidden({ error: 'réseau' }, {}, 1000 + 3 * 3600e3), hidden({}, { unread: true }), hidden({}, { busyOnly: true }), hidden({ lastSync: null })],
      [true, false, true, false, false, false, false], 'hidden only behind a connection that reads that calendar now');
    const { gcalShownByIcs } = require(repo + '/lib/items');
    const waits = (link) => gcalShownByIcs([{ id: 'g', type: 'gcal', lastSync: 1000, relogin: true, calendars: [{ id: 'Club@group.calendar.google.com' }] }, { id: 'l', type: 'ics', googleCalendar: 'club@group.calendar.google.com', ...link }], 2000).has('g');
    assert.deepStrictEqual([waits({ lastSync: 1500 }), waits({}), waits({ lastSync: 1500, error: '404' })], [true, false, false], 'the connection\'s copy gives way only to a link that reads the calendar now');
    const holidays = await acc.add({ type: 'ics', label: 'Vacances', url: 'https://calendar.google.com/calendar/ical/fr.french%23holiday%40group.v.calendar.google.com/public/basic.ics' });
    await until(() => !acc.running.has(holidays.id) && acc.list().find((x) => x.id === holidays.id)?.lastSync);
    assert.strictEqual(acc.list().find((x) => x.id === holidays.id).shownBy, undefined, 'a calendar the connection does not read stays');
    assert.ok(events().some((i) => i.source === holidays.id));
    const fresh2 = new Vault(root).scan(); // what the MCP server reads from the same caches
    assert.ok(![...fresh2.items.values()].some((i) => i.source === viaLink.id) && [...fresh2.items.values()].some((i) => i.source === holidays.id));
    acc.remove(id); // the connection goes: the link's events are back at once
    assert.ok(events().some((i) => i.source === viaLink.id && i.title === 'Match U20 à Gap'));
    assert.strictEqual(acc.list().find((x) => x.id === viaLink.id).shownBy, undefined);
    assert.ok([...new Vault(root).scan().items.values()].some((i) => i.source === viaLink.id));

    // ---------- the routes: sign-in from the page, a card validated by the user ----------
    require(repo + '/lib/ai-claude').status = async () => ({ loggedIn: false });
    const vaultDir = fs.mkdtempSync(path.join(scratch, 'gcal-srv-'));
    fs.writeFileSync(path.join(vaultDir, 'Note.md'), '# Note\n');
    srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
    const base = `http://127.0.0.1:${srv.port}`;
    const get = async (p) => (await fetch(base + p)).json();
    const post = async (p, body, h = {}) => { const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1', ...h }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
    const f2 = await post('/api/accounts/google', { client: JSON.stringify(CLIENT), label: 'Agenda perso', what: 'calendar' });
    assert.ok(f2.flowId && new URL(f2.url).searchParams.get('scope') === G.SCOPE_CALENDAR);
    await browser(f2.url);
    let s2 = null;
    await until(async () => (s2 = await get('/api/accounts/google?flow=' + f2.flowId)).status !== 'waiting');
    assert.strictEqual(s2.status, 'done', s2.error);
    let mine = null;
    await until(async () => (mine = (await get('/api/accounts')).find((x) => x.id === s2.accountId)) && mine.lastSync && !mine.syncing);
    assert.deepStrictEqual([mine.type, mine.label, mine.write, mine.events], ['gcal', 'Agenda perso', true, 5]);
    const list = await get(`/api/search?q=${encodeURIComponent('match U20 type:agenda')}`);
    const eventId = (list.results || list)[0].id;
    const proposed = await post('/api/actions/propose', { type: 'event_update', event: eventId, start: at(8, '16:00') }, { 'X-Cortex-Chat': 'c1' });
    assert.deepStrictEqual([proposed.status, proposed.warning], [200, null]);
    seen.writes.length = 0;
    assert.strictEqual((await post('/api/actions/event', { id: proposed.id })).status, 200);
    assert.deepStrictEqual(seen.writes.map((w) => [w[0], w[1], w[2], w[3].start.dateTime]), [['PUT', ME, 'match001', new Date(at(8, '16:00')).toISOString()]], 'changed at Google only once the user clicked');
    const blocked = await post('/api/actions/propose', { type: 'event_update', event: (await get(`/api/search?q=${encodeURIComponent('assemblée type:agenda')}`).then((x) => (x.results || x)[0].id)), title: 'x' }, { 'X-Cortex-Chat': 'c1' });
    assert.match(blocked.warning, /lecture seule pour toi/);
    assert.match((await post('/api/actions/event', { id: blocked.id })).error, /lecture seule pour toi/);
    console.log('google agenda: OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  google.close(); google.closeAllConnections?.();
  if (srv) { srv.close(); srv.server.closeAllConnections?.(); }
  process.exit(process.exitCode || 0); // the server leaves background timers running
});
