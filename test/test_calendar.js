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
  console.log('calendar tests OK');
  srv.close();
});
