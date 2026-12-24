// Fake agendas for the tests: an iCloud (CalDAV), a Google Calendar (token + API) and an Outlook (token + Graph), on one
// local server, each with a real store: what Cortex writes is there, and a test changes it as another device would.
//   const F = await agendas(); F.env(); F.accounts() -> what goes into accounts.json; F.ics, F.google, F.outlook: the stores
'use strict';
const http = require('http');
const { randomBytes } = require('crypto');

const USER = 'moi@exemple.fr'; const PASS = 'abcd-efgh-ijkl-mnop';
const secret = (s) => 'plain:' + Buffer.from(s).toString('base64');
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const C = 'xmlns:C="urn:ietf:params:xml:ns:caldav"';

async function agendas({ calendars = ['Maison'], googleCalendars = [{ id: USER, summary: 'Perso', primary: true, accessRole: 'owner' }], log = [] } = {}) {
  const ics = new Map(); // href -> { etag, data }
  const google = new Map(googleCalendars.map((c) => [c.id, new Map()])); // calendar -> id -> event
  const outlook = new Map(); // id -> event
  let rev = 0; let down = false; let delay = 0;
  const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(o === undefined ? '' : JSON.stringify(o)); };
  const dav = (req, res, p, body) => {
    if (req.headers.authorization !== 'Basic ' + Buffer.from(`${USER}:${PASS}`).toString('base64')) { res.writeHead(401); return res.end(); }
    const ms = (inner) => { res.writeHead(207, { 'Content-Type': 'application/xml' }); res.end(`<?xml version="1.0"?><multistatus xmlns="DAV:">${inner}</multistatus>`); };
    const one = (href, prop) => `<response><href>${href}</href><propstat><prop>${prop}</prop></propstat></response>`;
    if (req.method === 'PROPFIND' && p === '/dav/') return ms(one(p, '<current-user-principal><href>/dav/me/</href></current-user-principal>'));
    if (req.method === 'PROPFIND' && p === '/dav/me/') return ms(one(p, `<calendar-home-set xmlns="urn:ietf:params:xml:ns:caldav"><href xmlns="DAV:">/dav/cal/</href></calendar-home-set>`));
    if (req.method === 'PROPFIND' && p === '/dav/cal/') return ms(calendars.map((n, i) => one(`/dav/cal/${i}/`, `<resourcetype><collection/><calendar xmlns="urn:ietf:params:xml:ns:caldav"/></resourcetype><displayname>${xml(n)}</displayname>`)).join(''));
    if (req.method === 'REPORT') { // iCloud does not answer the search by UID, only the one by dates
      if (/text-match/.test(body)) return ms('');
      return ms([...ics].filter(([h]) => h.startsWith(p)).map(([h, r]) => one(h, `<getetag>${xml(r.etag)}</getetag><C:calendar-data ${C}>${xml(r.data)}</C:calendar-data>`)).join(''));
    }
    const cur = ics.get(p);
    if (req.headers['if-match'] && (!cur || cur.etag !== req.headers['if-match'])) { res.writeHead(412); return res.end(); }
    log.push(['caldav', req.method, p]);
    if (req.method === 'PUT') {
      if (req.headers['if-none-match'] === '*' && cur) { res.writeHead(412); return res.end(); }
      ics.set(p, { etag: `"v${++rev}"`, data: body }); res.writeHead(cur ? 204 : 201); return res.end();
    }
    if (req.method === 'DELETE') { if (!cur) { res.writeHead(404); return res.end(); } ics.delete(p); res.writeHead(204); return res.end(); }
    res.writeHead(404); res.end();
  };
  const gcal = (req, res, u, body) => {
    const p = decodeURIComponent(u.pathname.replace('/gcal/v3', ''));
    if (p === '/users/me/calendarList') return json(res, 200, { items: googleCalendars });
    const m = /^\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/.exec(p);
    const list = m && google.get(m[1] === 'primary' ? USER : m[1]);
    if (!list) return json(res, 404, { error: { message: 'Not Found' } });
    if (!m[2] && req.method === 'GET') return json(res, 200, { items: [...list.values()] });
    const cur = m[2] && list.get(m[2]);
    if (m[2] && !cur) return json(res, 404, { error: { message: 'Not Found' } });
    if (req.method === 'GET') return json(res, 200, cur);
    if (req.headers['if-match'] && cur && cur.etag !== req.headers['if-match']) return json(res, 412, { error: { message: 'Precondition Failed', errors: [{ reason: 'conditionNotMet' }] } });
    log.push(['google', req.method, m[2] || '']);
    if (req.method === 'DELETE') { list.delete(m[2]); res.writeHead(204); return res.end(); }
    const b = JSON.parse(body);
    if (cur && b.sequence !== undefined && b.sequence < (cur.sequence || 0)) return json(res, 400, { error: { message: 'Invalid sequence value.' } });
    const id = m[2] || randomBytes(8).toString('hex');
    const moved = cur && JSON.stringify([cur.start, cur.end]) !== JSON.stringify([b.start, b.end]);
    list.set(id, { ...b, id, status: 'confirmed', etag: `"${++rev}"`, updated: new Date().toISOString(), sequence: (cur?.sequence || 0) + (moved ? 1 : 0) });
    return json(res, 200, list.get(id));
  };
  const graph = (req, res, u, body) => {
    const p = decodeURIComponent(u.pathname.replace('/graph', ''));
    if (p === '/me/calendars') return json(res, 200, { value: [{ id: 'c1', name: 'Calendrier' }] });
    if (p === '/me/calendars/c1/calendarView') return json(res, 200, { value: [...outlook.values()] });
    if (p === '/me/events' && req.method === 'GET') { const uid = /iCalUId eq '(.*)'$/.exec(u.searchParams.get('$filter') || '')?.[1]; return json(res, 200, { value: [...outlook.values()].filter((e) => e.iCalUId === uid) }); }
    if (p.startsWith('/me/mail') || p.startsWith('/me/messages')) return json(res, 200, { id: 'x', value: [], '@odata.count': 0 });
    const id = (/^\/me\/events\/([^/]+)$/.exec(p) || [])[1];
    const cur = id && outlook.get(id);
    if (p !== '/me/events' && !cur) return json(res, 404, { error: { message: 'not found' } });
    if (req.method === 'GET') return json(res, 200, cur);
    log.push(['outlook', req.method, id || '']);
    if (req.method === 'DELETE') { outlook.delete(id); res.writeHead(204); return res.end(); }
    const b = JSON.parse(body); const key = id || 'E' + (++rev);
    outlook.set(key, { type: 'singleInstance', isAllDay: false, attendees: [], ...(cur || {}), ...b, id: key, iCalUId: cur?.iCalUId || 'uid' + key, changeKey: String(++rev) });
    return json(res, id ? 200 : 201, outlook.get(key));
  };
  const server = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => setTimeout(() => {
      const u = new URL(req.url, 'http://x');
      if (down) { res.writeHead(503); return res.end(); }
      if (u.pathname.endsWith('/token')) return json(res, 200, { access_token: 'at', refresh_token: 'rt', expires_in: 3600 });
      if (u.pathname.startsWith('/dav/')) return dav(req, res, decodeURIComponent(u.pathname), body);
      if (u.pathname.startsWith('/gcal/v3/')) return gcal(req, res, u, body);
      if (u.pathname.startsWith('/graph/')) return graph(req, res, u, body);
      json(res, 404, { error: { message: 'not found' } });
    }, delay));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base, ics, google, outlook, log, USER,
    set down(v) { down = v; }, set delay(v) { delay = v; },
    env() { Object.assign(process.env, { CORTEX_GOOGLE_TOKEN: base + '/token', CORTEX_GOOGLE_CALENDAR: base + '/gcal/v3', CORTEX_MS_LOGIN: base + '/login', CORTEX_MS_GRAPH: base + '/graph' }); },
    accounts: () => [
      { id: 'ic', type: 'caldav', label: 'iCloud', user: USER, server: base + '/dav/', secret: secret(PASS) },
      { id: 'go', type: 'gcal', label: 'Google Agenda', user: USER, clientId: 'x.apps.googleusercontent.com', secret: secret(JSON.stringify({ clientSecret: 's', refresh: 'r' })), calendars: googleCalendars.map((c) => ({ id: c.id, name: c.summary, primary: Boolean(c.primary), write: c.accessRole !== 'reader' })) },
      { id: 'ou', type: 'outlook', label: 'Outlook', user: USER, write: true, clientId: '11111111-2222-3333-4444-555555555555', secret: secret(JSON.stringify({ refresh: 'r' })) },
    ],
    // an event as another device wrote it on iCloud
    putIcs(uid, lines, cal = 0) { ics.set(`/dav/cal/${cal}/${encodeURIComponent(uid)}.ics`, { etag: `"v${++rev}"`, data: ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Apple Inc.//iPhone//FR', 'BEGIN:VEVENT', `UID:${uid}`, ...lines, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n') }); },
    // … and its text, by what it holds
    find: (re) => [...ics.values()].map((r) => r.data).find((d) => re.test(d)) || null,
    // another device changes something in it
    touch(re, from, to) { const r = [...ics.values()].find((x) => re.test(x.data)); r.data = r.data.replace(from, to); r.etag = `"v${++rev}"`; },
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }),
  };
}
module.exports = { agendas };
