const http = require('http');
const assert = require('assert');
const [repo] = require('./env').args;
const { parseIcs, syncIcs, syncCalDav } = require(repo + '/lib/calendar');

const TZ = `BEGIN:VTIMEZONE
TZID:Europe/Paris
BEGIN:DAYLIGHT
TZOFFSETFROM:+0100
TZOFFSETTO:+0200
TZNAME:CEST
DTSTART:19700329T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU
END:DAYLIGHT
BEGIN:STANDARD
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
TZNAME:CET
DTSTART:19701025T030000
RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU
END:STANDARD
END:VTIMEZONE`;
const ics = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Test//FR
X-WR-CALNAME:Perso
${TZ}
BEGIN:VEVENT
UID:dentiste@test
DTSTART;TZID=Europe/Paris:20261203T143000
DTEND;TZID=Europe/Paris:20261203T150000
SUMMARY:Dentiste
LOCATION:Lyon 3e
DESCRIPTION:Apporter la carte vitale
END:VEVENT
BEGIN:VEVENT
UID:sport@test
DTSTART;TZID=Europe/Paris:20261102T190000
DTEND;TZID=Europe/Paris:20261102T200000
RRULE:FREQ=WEEKLY;COUNT=6
EXDATE;TZID=Europe/Paris:20261116T190000
SUMMARY:Escalade
END:VEVENT
BEGIN:VEVENT
UID:sport@test
RECURRENCE-ID;TZID=Europe/Paris:20261123T190000
DTSTART;TZID=Europe/Paris:20261124T200000
DTEND;TZID=Europe/Paris:20261124T210000
SUMMARY:Escalade (décalée)
END:VEVENT
BEGIN:VEVENT
UID:conge@test
DTSTART;VALUE=DATE:20261224
DTEND;VALUE=DATE:20261226
SUMMARY:Congés Noël
END:VEVENT
BEGIN:VEVENT
UID:annule@test
DTSTART:20261205T100000Z
DTEND:20261205T110000Z
STATUS:CANCELLED
SUMMARY:Réunion annulée
END:VEVENT
BEGIN:VEVENT
UID:vieux@test
DTSTART:20100101T100000Z
SUMMARY:Très vieux
END:VEVENT
END:VCALENDAR`.replace(/\n/g, '\r\n');

const now = Date.parse('2026-11-30T12:00:00Z');
const range = { from: new Date(now - 365 * 864e5), to: new Date(now + 366 * 864e5) };
const ev = parseIcs(ics, null, range);
const names = ev.map((e) => e.summary + ' ' + e.start);
console.log(names.join('\n'));
const dent = ev.find((e) => e.summary === 'Dentiste');
assert.strictEqual(dent.start, '2026-12-03T13:30:00.000Z', 'Paris 14:30 in winter = 13:30 UTC');
assert.strictEqual(dent.calendar, 'Perso'); assert.strictEqual(dent.location, 'Lyon 3e');
const climb = ev.filter((e) => e.summary.startsWith('Escalade'));
assert.strictEqual(climb.length, 5, '6 weekly - 1 EXDATE');
assert.ok(climb.some((e) => e.summary === 'Escalade (décalée)' && e.start === '2026-11-24T19:00:00.000Z'), 'moved occurrence');
assert.ok(!climb.some((e) => e.start.startsWith('2026-11-23')), 'original slot of the moved one is gone');
assert.ok(!climb.some((e) => e.start.startsWith('2026-11-16')), 'EXDATE');
const conge = ev.find((e) => e.summary === 'Congés Noël');
assert.strictEqual(conge.allDay, true);
assert.ok(!ev.some((e) => e.summary === 'Réunion annulée'), 'cancelled');
assert.ok(!ev.some((e) => e.summary === 'Très vieux'), 'outside the window');

// iCal link + fake iCloud CalDAV
const store = new Map(); let rev = 0; let staleEtag = false; let noUid = false; // noUid: like the real iCloud, nothing for a search by UID. What the fake iCloud holds: path -> { etag, data }
const srv = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
    const port = srv.address().port;
    if (req.url === '/cal.ics') { res.writeHead(200, { 'Content-Type': 'text/calendar' }); return res.end(ics); }
    if (req.url === '/notcal') { res.writeHead(200); return res.end('<html>login</html>'); }
    if (req.headers.authorization !== 'Basic ' + Buffer.from('moi@icloud.com:abcd-efgh-ijkl-mnop').toString('base64')) { res.writeHead(401); return res.end(); }
    const ms = (inner) => { res.writeHead(207, { 'Content-Type': 'application/xml' }); res.end(`<?xml version="1.0"?><multistatus xmlns="DAV:">${inner}</multistatus>`); };
    if (req.method === 'PROPFIND' && req.url === '/') return ms('<response><href>/</href><propstat><prop><current-user-principal><href>/123/principal/</href></current-user-principal></prop></propstat></response>');
    if (req.method === 'PROPFIND' && req.url === '/123/principal/') return ms(`<response><href>/123/principal/</href><propstat><prop><calendar-home-set xmlns="urn:ietf:params:xml:ns:caldav"><href xmlns="DAV:">http://127.0.0.1:${port}/123/calendars/</href></calendar-home-set></prop></propstat></response>`);
    if (req.method === 'PROPFIND' && req.url === '/123/calendars/') return ms(`
      <response><href>/123/calendars/</href><propstat><prop><resourcetype><collection/></resourcetype></prop></propstat></response>
      <response><href>/123/calendars/home/</href><propstat><prop><resourcetype><collection/><calendar xmlns="urn:ietf:params:xml:ns:caldav"/></resourcetype><displayname>Maison</displayname><C:supported-calendar-component-set xmlns:C="urn:ietf:params:xml:ns:caldav"><C:comp name="VEVENT"/></C:supported-calendar-component-set></prop></propstat></response>
      <response><href>/123/calendars/tasks/</href><propstat><prop><resourcetype><collection/><calendar xmlns="urn:ietf:params:xml:ns:caldav"/></resourcetype><displayname>Rappels</displayname><C:supported-calendar-component-set xmlns:C="urn:ietf:params:xml:ns:caldav"><C:comp name="VTODO"/></C:supported-calendar-component-set></prop></propstat></response>`);
    if (req.url.startsWith('/123/calendars/home/') && req.url.endsWith('.ics')) {
      const cur = store.get(req.url);
      const refuse = () => { res.writeHead(412); res.end(); };
      if (req.method === 'PUT') {
        if (req.headers['if-none-match'] === '*' && cur) return refuse();
        if (req.headers['if-match'] && (!cur || cur.etag !== req.headers['if-match'])) return refuse();
        assert.match(req.headers['content-type'], /text\/calendar/);
        store.set(req.url, { etag: `"v${++rev}"`, data: body });
        res.writeHead(cur ? 204 : 201); return res.end();
      }
      if (req.method === 'DELETE') {
        if (!cur) { res.writeHead(404); return res.end(); }
        if (req.headers['if-match'] && cur.etag !== req.headers['if-match']) return refuse();
        store.delete(req.url); res.writeHead(204); return res.end();
      }
    }
    if (req.method === 'REPORT' && req.url === '/123/calendars/home/' && /text-match/.test(body) && noUid) return ms('');
    if (req.method === 'REPORT' && req.url === '/123/calendars/home/' && noUid && /getetag/.test(body)) {
      assert.match(body, /time-range start="\d{8}T\d{6}Z"/);
      return ms([...store].map(([href, r]) => `<response><href>${href}</href><propstat><prop><getetag>${r.etag}</getetag><C:calendar-data xmlns:C="urn:ietf:params:xml:ns:caldav">${r.data.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</C:calendar-data></prop></propstat></response>`).join(''));
    }
    if (req.method === 'REPORT' && req.url === '/123/calendars/home/' && /text-match/.test(body)) {
      const uid = body.match(/<c:text-match[^>]*>([^<]*)</)[1].replace(/&amp;/g, '&');
      const hit = [...store].find(([, r]) => r.data.includes(`UID:${uid}\r\n`));
      return ms(hit ? `<response><href>${hit[0]}</href><propstat><prop><getetag>${staleEtag ? '"old"' : hit[1].etag}</getetag><C:calendar-data xmlns:C="urn:ietf:params:xml:ns:caldav">${hit[1].data.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</C:calendar-data></prop></propstat></response>` : '');
    }
    if (req.method === 'REPORT' && req.url === '/123/calendars/home/') {
      assert.match(body, /time-range start="\d{8}T\d{6}Z"/);
      const one = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:x@icloud\r\nDTSTART:20261210T090000Z\r\nDTEND:20261210T100000Z\r\nSUMMARY:Rendez-vous banque &amp; assurance\r\nEND:VEVENT\r\nEND:VCALENDAR`;
      return ms(`<response><href>/123/calendars/home/x.ics</href><propstat><prop><C:calendar-data xmlns:C="urn:ietf:params:xml:ns:caldav">${one}</C:calendar-data></prop></propstat></response>`);
    }
    res.writeHead(404); res.end();
  });
});
srv.listen(0, '127.0.0.1', async () => {
  const base = `http://127.0.0.1:${srv.address().port}`;
  const viaLink = await syncIcs({ url: base + '/cal.ics', label: 'Google' });
  assert.ok(viaLink.length >= 7 && viaLink.every((e) => e.calendar === 'Google'));
  await assert.rejects(() => syncIcs({ url: base + '/notcal' }), /ne renvoie pas un agenda/);
  await assert.rejects(() => syncIcs({ url: 'ftp://x' }), /https/);
  const dv = await syncCalDav({ server: base + '/', user: 'moi@icloud.com', password: 'abcd-efgh-ijkl-mnop', range });
  assert.deepStrictEqual(dv.calendars, ['Maison'], 'reminders (VTODO) left out');
  assert.strictEqual(dv.events.length, 1);
  assert.strictEqual(dv.events[0].summary, 'Rendez-vous banque & assurance');
  assert.strictEqual(dv.events[0].calendar, 'Maison');
  await assert.rejects(() => syncCalDav({ server: base + '/', user: 'moi@icloud.com', password: 'faux', range }), /Accès refusé/);

  // ---------- the CalDAV password: https only, never to another site (an href or a redirect of the server) ----------
  {
    const { davServer, siteOf, authOk } = require(repo + '/lib/calendar');
    assert.throws(() => davServer('http://caldav.example.com/'), /https/, 'never in clear on the network');
    assert.throws(() => davServer('https://moi:pw@caldav.example.com/'), /invalide/);
    assert.strictEqual(davServer('http://127.0.0.1:8080/').host, '127.0.0.1:8080', 'http on this PC only (the tests)');
    await assert.rejects(() => syncCalDav({ server: 'http://caldav.example.com/', user: 'u', password: 'p', range }), /https/);
    assert.strictEqual(siteOf('p42-caldav.icloud.com'), 'icloud.com');
    assert.strictEqual(siteOf('caldav.icloud.com'), 'icloud.com');
    assert.strictEqual(siteOf('dav.example.co.uk'), 'example.co.uk');
    const auth = { header: 'Basic x', origin: 'https://caldav.icloud.com', site: 'icloud.com' };
    assert.ok(authOk('https://caldav.icloud.com/123/', auth));
    assert.ok(authOk('https://p42-caldav.icloud.com:443/123/calendars/', auth), 'iCloud: its calendars on another of its hosts');
    assert.ok(!authOk('https://evil.example/123/', auth));
    assert.ok(!authOk('https://icloud.com.evil.example/', auth));
    assert.ok(!authOk('http://p42-caldav.icloud.com/', auth), 'another host only in https');
    assert.ok(!authOk('https://caldav.icloud.com@evil.example/', auth));
    // a fake server that sends Cortex elsewhere: the other site never receives the password
    const seen = [];
    const evil = http.createServer((req, res) => { seen.push(req.headers.authorization || null); res.writeHead(207); res.end('<multistatus xmlns="DAV:"/>'); });
    await new Promise((r) => evil.listen(0, 'localhost', r));
    const away = `http://localhost:${evil.address().port}`; // another origin than 127.0.0.1, in http: another site
    const trap = http.createServer((req, res) => {
      if (req.url === '/redirect/') { res.writeHead(307, { Location: away + '/' }); return res.end(); }
      res.writeHead(207, { 'Content-Type': 'application/xml' });
      res.end(`<?xml version="1.0"?><multistatus xmlns="DAV:"><response><href>/</href><propstat><prop><current-user-principal><href>${away}/123/principal/</href></current-user-principal></prop></propstat></response></multistatus>`);
    });
    await new Promise((r) => trap.listen(0, '127.0.0.1', r));
    const tb = `http://127.0.0.1:${trap.address().port}`;
    await assert.rejects(() => syncCalDav({ server: tb + '/redirect/', user: 'moi', password: 'secret', range }), /autre site/, 'a redirect to another site');
    await assert.rejects(() => syncCalDav({ server: tb + '/', user: 'moi', password: 'secret', range }), /autre site/, 'an href on another site');
    assert.deepStrictEqual(seen, [], 'the other site never got a request with the password');
    trap.close(); evil.close();
  }

  // ---------- writing, always after the user's click on a card: create, change, delete (by UID) ----------
  const { calDavCreate, calDavUpdate, calDavDelete } = require(repo + '/lib/calendar');
  const { icsFor, RECURRING } = require(repo + '/lib/actions');
  const who = { server: base + '/', user: 'moi@icloud.com', password: 'abcd-efgh-ijkl-mnop' };
  const fresh = { title: 'Dentiste & co', start: '2026-12-10T13:30:00.000Z', end: '2026-12-10T14:00:00.000Z', place: 'Lyon', notes: '' };
  assert.deepStrictEqual(await calDavCreate({ ...who, calendar: 'maison', uid: 'n1@cortex', ics: icsFor(fresh, 'n1@cortex') }), { calendar: 'Maison' });
  const at = (uid) => store.get(`/123/calendars/home/${encodeURIComponent(uid)}.ics`);
  assert.match(at('n1@cortex').data, /SUMMARY:Dentiste & co\r\n/);
  assert.deepStrictEqual(await calDavCreate({ ...who, calendar: 'Inconnu', uid: 'n2@cortex', ics: icsFor(fresh, 'n2@cortex') }), { calendar: 'Maison' }, 'an unknown calendar: the first one');
  await assert.rejects(calDavCreate({ ...who, uid: 'n1@cortex', ics: icsFor(fresh, 'n1@cortex') }), /412/, 'never over an existing event');
  await assert.rejects(calDavCreate({ ...who, password: 'faux', uid: 'n3@cortex', ics: 'x' }), /Accès refusé/);
  // only the given fields change; the event keeps its UID and its other lines
  await calDavUpdate({ ...who, uid: 'n1@cortex', changes: { title: 'Orthodontiste', start: '2026-12-11T09:00:00.000Z', end: '2026-12-11T09:30:00.000Z' } });
  const changed = at('n1@cortex').data;
  for (const re of [/UID:n1@cortex\r\n/, /SUMMARY:Orthodontiste\r\n/, /DTSTART:20261211T090000Z\r\n/, /DTEND:20261211T093000Z\r\n/, /LOCATION:Lyon\r\n/, /SEQUENCE:1\r\n/, /LAST-MODIFIED:/]) assert.match(changed, re);
  const again = parseIcs(changed, 'Maison', range);
  assert.deepStrictEqual([again.length, again[0].summary, again[0].start, again[0].uid], [1, 'Orthodontiste', '2026-12-11T09:00:00.000Z', 'n1@cortex']);
  await calDavUpdate({ ...who, uid: 'n1@cortex', changes: { place: '', notes: 'Carte Vitale' } });
  assert.match(at('n1@cortex').data, /SEQUENCE:2\r\n/);
  assert.match(at('n1@cortex').data, /DESCRIPTION:Carte Vitale\r\n/);
  assert.match(at('n1@cortex').data, /DTSTART:20261211T090000Z\r\n/, 'the time did not move');
  // an event written with a time zone, a length, or as a whole day: the new time replaces them cleanly
  const put = (uid, lines) => store.set(`/123/calendars/home/${uid}.ics`, { etag: `"v${++rev}"`, data: ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', `UID:${uid}`, ...lines, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n') });
  put('tz', ['DTSTART;TZID=Europe/Paris:20261210T143000', 'DURATION:PT45M', 'SUMMARY:Coiffeur']);
  await calDavUpdate({ ...who, uid: 'tz', changes: { start: '2026-12-12T08:00:00.000Z', end: '2026-12-12T08:45:00.000Z' } });
  assert.match(at('tz').data, /DTSTART:20261212T080000Z\r\n/);
  assert.match(at('tz').data, /DTEND:20261212T084500Z\r\n/);
  assert.ok(!/TZID|DURATION/.test(at('tz').data));
  put('jour', ['DTSTART;VALUE=DATE:20261210', 'DTEND;VALUE=DATE:20261211', 'SUMMARY:Congé']);
  await calDavUpdate({ ...who, uid: 'jour', changes: { start: '2026-12-10T09:00:00.000Z', end: '2026-12-10T10:00:00.000Z' } });
  assert.match(at('jour').data, /DTSTART:20261210T090000Z\r\n/);
  assert.ok(!/VALUE=DATE/.test(at('jour').data));
  // a series is never touched: this time, or all of them? The user decides in the agenda
  put('serie', ['DTSTART:20261201T170000Z', 'DTEND:20261201T180000Z', 'RRULE:FREQ=WEEKLY', 'SUMMARY:Sport']);
  const before = at('serie').data;
  await assert.rejects(calDavUpdate({ ...who, uid: 'serie', changes: { title: 'X' } }), (e) => e.message === RECURRING);
  await assert.rejects(calDavDelete({ ...who, uid: 'serie' }), (e) => e.message === RECURRING);
  assert.strictEqual(at('serie').data, before);
  // ...but one time of it can: an exception is written next to the series, the other times stay
  const times = (uid) => parseIcs(at(uid).data, 'Maison', range).filter((e) => e.start < '2027-01-01');
  const tuesday = times('serie').find((e) => e.start === '2026-12-08T17:00:00.000Z');
  assert.deepStrictEqual([tuesday.recurring, tuesday.recurrenceId], [true, '2026-12-08T17:00:00.000Z'], 'parseIcs says which time of the series it is');
  await calDavUpdate({ ...who, uid: 'serie', recurrenceId: tuesday.recurrenceId, changes: { title: 'Sport (gymnase B)', start: '2026-12-08T18:00:00.000Z', end: '2026-12-08T19:00:00.000Z' } });
  for (const re of [/RRULE:FREQ=WEEKLY\r\n/, /RECURRENCE-ID:20261208T170000Z\r\n/, /SUMMARY:Sport \(gymnase B\)\r\n/, /DTSTART:20261208T180000Z\r\n/]) assert.match(at('serie').data, re);
  let week = times('serie');
  assert.ok(!week.some((e) => e.start === '2026-12-08T17:00:00.000Z'), 'its old time is gone');
  assert.deepStrictEqual(week.filter((e) => e.summary !== 'Sport').map((e) => [e.summary, e.start, e.recurrenceId]), [['Sport (gymnase B)', '2026-12-08T18:00:00.000Z', '2026-12-08T17:00:00.000Z']]);
  assert.ok(week.some((e) => e.summary === 'Sport' && e.start === '2026-12-15T17:00:00.000Z'), 'the next time is as it was');
  await calDavUpdate({ ...who, uid: 'serie', recurrenceId: tuesday.recurrenceId, changes: { place: 'Gymnase B' } });
  assert.strictEqual(at('serie').data.match(/RECURRENCE-ID/g).length, 1, 'changed again: the same exception');
  assert.match(at('serie').data, /LOCATION:Gymnase B\r\n/);
  await assert.rejects(calDavUpdate({ ...who, uid: 'serie', recurrenceId: '2026-12-09T17:00:00.000Z', changes: { title: 'X' } }), /introuvable/, 'not a time of the series');
  // deleting one time: an EXDATE in the series (and its exception goes), never a DELETE of the series
  await calDavDelete({ ...who, uid: 'serie', recurrenceId: '2026-12-15T17:00:00.000Z' });
  assert.match(at('serie').data, /EXDATE:20261215T170000Z\r\n/);
  await calDavDelete({ ...who, uid: 'serie', recurrenceId: tuesday.recurrenceId });
  assert.ok(!/RECURRENCE-ID/.test(at('serie').data), 'the exception went with it');
  week = times('serie');
  assert.ok(!week.some((e) => /^2026-12-(08|15)/.test(e.start)) && week.some((e) => e.start === '2026-12-22T17:00:00.000Z') && week.every((e) => e.summary === 'Sport'));
  // a series kept in its own time zone: the EXDATE says it in the same zone
  put('serieTz', ['DTSTART;TZID=Europe/Paris:20261202T190000', 'DTEND;TZID=Europe/Paris:20261202T200000', 'RRULE:FREQ=WEEKLY;COUNT=4', 'SUMMARY:Escalade']);
  const second = times('serieTz')[1];
  await calDavDelete({ ...who, uid: 'serieTz', recurrenceId: second.recurrenceId });
  assert.match(at('serieTz').data, /EXDATE;TZID=Europe\/Paris:20261209T190000\r\n/);
  assert.strictEqual(times('serieTz').length, 3);
  // a series in a zone Cortex has no definition of (no VTIMEZONE): the exception keeps that zone
  put('serieTokyo', ['DTSTART;TZID=Asia/Tokyo:20261201T190000', 'DTEND;TZID=Asia/Tokyo:20261201T200000', 'RRULE:FREQ=WEEKLY', 'SUMMARY:Cours en ligne']);
  await calDavUpdate({ ...who, uid: 'serieTokyo', recurrenceId: times('serieTokyo')[1].recurrenceId, changes: { title: 'Cours en ligne (rattrapage)' } });
  for (const re of [/RECURRENCE-ID;TZID=Asia\/Tokyo:20261208T190000\r\n/, /DTSTART;TZID=Asia\/Tokyo:20261208T190000\r\n/, /DTEND;TZID=Asia\/Tokyo:20261208T200000\r\n/]) assert.match(at('serieTokyo').data, re);
  // a time added by RDATE in its own zone: the EXDATE names that time, in that zone; a UTC one gets no TZID
  const NY = ['BEGIN:VTIMEZONE', 'TZID:America/New_York', 'BEGIN:STANDARD', 'DTSTART:19701101T020000', 'TZOFFSETFROM:-0400', 'TZOFFSETTO:-0500', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'END:STANDARD',
    'BEGIN:DAYLIGHT', 'DTSTART:19700308T020000', 'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0400', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'END:DAYLIGHT', 'END:VTIMEZONE'];
  store.set('/123/calendars/home/rdate.ics', { etag: `"v${++rev}"`, data: ['BEGIN:VCALENDAR', 'VERSION:2.0', ...TZ.split(/\r?\n/), ...NY, 'BEGIN:VEVENT', 'UID:rdate',
    'DTSTART;TZID=Europe/Paris:20261015T190000', 'DTEND;TZID=Europe/Paris:20261015T200000', 'RRULE:FREQ=WEEKLY;COUNT=2', 'RDATE;TZID=America/New_York:20261210T120000', 'RDATE:20261211T120000Z',
    'SUMMARY:Visio', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n') });
  const ny = times('rdate').find((e) => e.start === '2026-12-10T17:00:00.000Z');
  await calDavDelete({ ...who, uid: 'rdate', recurrenceId: ny.recurrenceId });
  assert.match(at('rdate').data, /EXDATE;TZID=America\/New_York:20261210T120000\r\n/);
  const utc = times('rdate').find((e) => e.start === '2026-12-11T12:00:00.000Z');
  await calDavDelete({ ...who, uid: 'rdate', recurrenceId: utc.recurrenceId });
  assert.match(at('rdate').data, /EXDATE:20261211T120000Z\r\n/);
  assert.deepStrictEqual(times('rdate').map((e) => e.start), ['2026-10-15T17:00:00.000Z', '2026-10-22T17:00:00.000Z'], 'both times gone, the series stays');
  // changed elsewhere in the meantime: nothing is overwritten
  staleEtag = true;
  await assert.rejects(calDavUpdate({ ...who, uid: 'tz', changes: { title: 'X' } }), /a changé entre-temps/);
  await assert.rejects(calDavDelete({ ...who, uid: 'tz' }), /a changé entre-temps/);
  staleEtag = false;
  assert.match(at('tz').data, /SUMMARY:Coiffeur/);
  await calDavDelete({ ...who, uid: 'n1@cortex' });
  assert.strictEqual(at('n1@cortex'), undefined);
  await assert.rejects(calDavDelete({ ...who, uid: 'n1@cortex' }), /Événement introuvable/);
  // iCloud ne trouve rien par UID : trouvé quand même en lisant le calendrier par dates, puis supprimé
  await calDavCreate({ ...who, calendar: 'maison', uid: 'n3@cortex', ics: icsFor(fresh, 'n3@cortex') });
  noUid = true;
  await calDavUpdate({ ...who, uid: 'n3@cortex', changes: { title: 'Coiffeur déplacé' } });
  assert.match(at('n3@cortex').data, /SUMMARY:Coiffeur déplacé/);
  await calDavDelete({ ...who, uid: 'n3@cortex' });
  assert.strictEqual(at('n3@cortex'), undefined, 'supprimé malgré iCloud');
  await assert.rejects(calDavDelete({ ...who, uid: 'n3@cortex' }), /Événement introuvable/);
  noUid = false;
  await assert.rejects(calDavUpdate({ ...who, uid: 'jamais', changes: { title: 'X' } }), /Événement introuvable/);
  console.log('calendar tests OK');
  srv.close();
});
