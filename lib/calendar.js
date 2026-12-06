// Calendars, read-only: an iCal link (Google Calendar "secret address", Outlook "published calendar")
// or CalDAV (iCloud, with an app-specific password). Recurring events are expanded over a window
// (1 year back, 1 year ahead) with ical.js; time zones come from the calendar's own VTIMEZONEs.
'use strict';
const ICALmod = require('ical.js');

const ICAL = ICALmod.default || ICALmod;
const MAX_BYTES = 25 * 1024 * 1024;
const MAX_PER_EVENT = 400; // occurrences of one recurring event inside the window
const DAY = 864e5;

const windowRange = (now = Date.now()) => ({ from: new Date(now - 365 * DAY), to: new Date(now + 366 * DAY) });

// ---------- iCalendar text -> occurrences ----------
function parseIcs(text, calendarName, range = windowRange()) {
  const root = new ICAL.Component(ICAL.parse(text));
  const name = calendarName || root.getFirstPropertyValue('x-wr-calname') || 'Agenda';
  for (const tz of root.getAllSubcomponents('vtimezone')) {
    try { ICAL.TimezoneService.register(tz); } catch { /* duplicate or broken zone */ }
  }
  const masters = new Map();
  const exceptions = [];
  for (const vevent of root.getAllSubcomponents('vevent')) {
    const ev = new ICAL.Event(vevent);
    if (String(vevent.getFirstPropertyValue('status') || '').toUpperCase() === 'CANCELLED' && !ev.isRecurrenceException()) continue;
    if (ev.isRecurrenceException()) exceptions.push(ev);
    else masters.set(ev.uid, ev);
  }
  for (const ex of exceptions) { const m = masters.get(ex.uid); if (m) m.relateException(ex); }

  const out = [];
  // recurring: one occurrence of a series (Cortex never changes those: this time, or all of them?)
  const push = (ev, start, end, recurring = true) => {
    const s = start.toJSDate();
    const e = end ? end.toJSDate() : null;
    if ((e || s) < range.from || s > range.to) return;
    out.push({
      uid: ev.uid, start: s.toISOString(), end: e ? e.toISOString() : null, allDay: start.isDate,
      summary: ev.summary || '', location: ev.location || '', description: String(ev.description || '').slice(0, 2000), calendar: name,
      ...(recurring ? { recurring: true } : {}),
    });
  };
  for (const ev of masters.values()) {
    try {
      if (!ev.isRecurring()) { push(ev, ev.startDate, ev.endDate, false); continue; }
      const it = ev.iterator();
      let next; let n = 0;
      while ((next = it.next()) && n < MAX_PER_EVENT * 3) {
        n++;
        const occ = ev.getOccurrenceDetails(next);
        if (occ.startDate.toJSDate() > range.to) break;
        if (String(occ.item.component.getFirstPropertyValue('status') || '').toUpperCase() === 'CANCELLED') continue;
        push(occ.item, occ.startDate, occ.endDate);
      }
    } catch (e) { /* one broken event never stops the calendar */ }
  }
  // orphan exceptions (their series is outside the feed): keep them as single events
  for (const ex of exceptions) if (!masters.has(ex.uid)) push(ex, ex.startDate, ex.endDate);
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

async function getText(url, opts = {}) {
  const res = await fetch(url, { ...opts, redirect: 'follow', signal: AbortSignal.timeout(60000) });
  if (res.status === 401 || res.status === 403) throw Object.assign(new Error('Accès refusé (identifiants ou lien privé incorrects)'), { status: res.status });
  if (!res.ok && res.status !== 207) throw Object.assign(new Error(`Le serveur d'agenda répond ${res.status}`), { status: res.status });
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new Error('Agenda trop gros');
  return { text, url: res.url || url };
}

// ---------- iCal link ----------
async function syncIcs({ url, label }) {
  const u = String(url).trim().replace(/^webcals?:\/\//i, 'https://');
  if (!/^https:\/\//i.test(u) && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/i.test(u)) throw new Error('Le lien doit commencer par https:// ou webcal://'); // http only for local tests
  const { text } = await getText(u, { headers: { Accept: 'text/calendar, */*' } });
  if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error("Ce lien ne renvoie pas un agenda iCal (copie bien l'adresse au format iCal)");
  return parseIcs(text, label || undefined);
}

// ---------- CalDAV (iCloud) ----------
const tag = (name) => `(?:[\\w-]+:)?${name}`;
const blocks = (xml, name) => [...xml.matchAll(new RegExp(`<${tag(name)}\\b[^>]*>([\\s\\S]*?)<\\/${tag(name)}>`, 'gi'))].map((m) => m[1]);
const first = (xml, name) => blocks(xml, name)[0];
const hrefIn = (xml, name) => { const b = first(xml, name); return b ? (first(b, 'href') || '').trim() : null; };
const xmlText = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#13;/g, '\r').replace(/&amp;/g, '&');

async function dav(url, method, body, auth, depth) {
  return getText(url, {
    method,
    headers: { Authorization: auth, 'Content-Type': 'application/xml; charset=utf-8', Depth: String(depth), Accept: 'application/xml, text/xml' },
    body,
  });
}

const abs = (href, base) => new URL(href, base).toString();

// the account's calendars that hold events: [{ href, name }]
async function calDavCalendars({ server = 'https://caldav.icloud.com/', user, password }) {
  const auth = 'Basic ' + Buffer.from(`${user}:${password}`).toString('base64');
  // 1. who am I
  let r = await dav(server, 'PROPFIND', '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>', auth, 0);
  const principal = hrefIn(r.text, 'current-user-principal');
  if (!principal) throw new Error('Compte CalDAV introuvable (identifiant ou mot de passe pour app incorrect ?)');
  // 2. where are my calendars
  r = await dav(abs(principal, r.url), 'PROPFIND', '<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-home-set/></d:prop></d:propfind>', auth, 0);
  const homeHref = hrefIn(r.text, 'calendar-home-set');
  if (!homeHref) throw new Error('Aucun dossier de calendriers sur ce compte');
  const home = abs(homeHref, r.url);
  // 3. the calendars that hold events
  r = await dav(home, 'PROPFIND', '<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:resourcetype/><d:displayname/><c:supported-calendar-component-set/></d:prop></d:propfind>', auth, 1);
  const calendars = blocks(r.text, 'response').map((resp) => ({
    href: abs((first(resp, 'href') || '').trim(), r.url),
    name: xmlText(first(resp, 'displayname') || '').trim(),
    isCal: new RegExp(`<${tag('calendar')}\\b`, 'i').test(first(resp, 'resourcetype') || ''),
    comps: first(resp, 'supported-calendar-component-set') || '',
  })).filter((c) => c.isCal && (!c.comps || /VEVENT/i.test(c.comps)));
  return { auth, calendars };
}

async function syncCalDav({ server, user, password, range = windowRange() }) {
  const { auth, calendars } = await calDavCalendars({ server, user, password });
  // events of each calendar in the window (recurrences expanded here)
  const fmt = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const events = [];
  for (const cal of calendars) {
    const q = `<?xml version="1.0"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${fmt(range.from)}" end="${fmt(range.to)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
    let res;
    try { res = await dav(cal.href, 'REPORT', q, auth, 1); } catch { continue; } // one unreadable calendar never stops the others
    for (const data of blocks(res.text, 'calendar-data')) {
      try { events.push(...parseIcs(xmlText(data), cal.name || 'iCloud', range)); } catch { /* broken event */ }
    }
  }
  return { events: events.sort((a, b) => a.start.localeCompare(b.start)), calendars: calendars.map((c) => c.name) };
}

// ---------- CalDAV, writing: always after the user's click on a card (lib/actions.js) ----------
const ICS = { 'Content-Type': 'text/calendar; charset=utf-8' };
const stale = (e) => (e.status === 412 ? new Error('Cet événement a changé entre-temps : relance la synchronisation, puis redemande.') : e);

// a new event in the calendar called `calendar` (else the account's first one)
async function calDavCreate({ server, user, password, calendar, ics, uid }) {
  const { auth, calendars } = await calDavCalendars({ server, user, password });
  if (!calendars.length) throw new Error('Aucun calendrier modifiable sur ce compte.');
  const want = String(calendar || '').trim().toLowerCase();
  const cal = calendars.find((c) => c.name.toLowerCase() === want) || calendars[0];
  const href = cal.href.replace(/\/?$/, '/') + encodeURIComponent(uid) + '.ics';
  await getText(href, { method: 'PUT', headers: { Authorization: auth, ...ICS, 'If-None-Match': '*' }, body: ics });
  return { calendar: cal.name };
}

// where the event with this UID lives: { href, etag, data }
async function calDavFind({ server, user, password, uid }) {
  const { auth, calendars } = await calDavCalendars({ server, user, password });
  const esc = String(uid).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const q = `<?xml version="1.0"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:prop-filter name="UID"><c:text-match collation="i;octet">${esc}</c:text-match></c:prop-filter></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
  for (const cal of calendars) {
    let res;
    try { res = await dav(cal.href, 'REPORT', q, auth, 1); } catch { continue; }
    for (const resp of blocks(res.text, 'response')) {
      const data = first(resp, 'calendar-data');
      if (!data) continue;
      return { auth, href: abs((first(resp, 'href') || '').trim(), res.url), etag: xmlText(first(resp, 'getetag') || '').trim(), data: xmlText(data) };
    }
  }
  throw new Error('Événement introuvable dans cet agenda : il a peut-être déjà été supprimé.');
}

// the single VEVENT of a resource; a series (RRULE, or several VEVENTs) is refused
function singleEvent(data) {
  const root = new ICAL.Component(ICAL.parse(data));
  const events = root.getAllSubcomponents('vevent');
  if (events.length !== 1 || events[0].hasProperty('rrule') || events[0].hasProperty('rdate') || events[0].hasProperty('recurrence-id')) throw new Error(require('./actions').RECURRING);
  return { root, vevent: events[0] };
}

// changes: { title, start, end, place, notes } (ISO dates), only the given fields change
async function calDavUpdate({ server, user, password, uid, changes }) {
  const found = await calDavFind({ server, user, password, uid });
  const { root, vevent } = singleEvent(found.data);
  // the new time is written in UTC: the property loses the time zone (or the "whole day") it had
  const setTime = (name, iso) => {
    const prop = vevent.getFirstProperty(name) || vevent.addProperty(new ICAL.Property(name));
    prop.removeParameter('tzid');
    prop.setValue(ICAL.Time.fromJSDate(new Date(iso), true));
  };
  if (changes.title !== undefined) vevent.updatePropertyWithValue('summary', changes.title);
  if (changes.start) setTime('dtstart', changes.start);
  if (changes.end) { vevent.removeAllProperties('duration'); setTime('dtend', changes.end); }
  if (changes.place !== undefined) vevent.updatePropertyWithValue('location', changes.place);
  if (changes.notes !== undefined) vevent.updatePropertyWithValue('description', changes.notes);
  vevent.updatePropertyWithValue('sequence', Number(vevent.getFirstPropertyValue('sequence') || 0) + 1);
  vevent.updatePropertyWithValue('last-modified', ICAL.Time.fromJSDate(new Date(), true));
  try { await getText(found.href, { method: 'PUT', headers: { Authorization: found.auth, ...ICS, ...(found.etag ? { 'If-Match': found.etag } : {}) }, body: root.toString() }); }
  catch (e) { throw stale(e); }
}

async function calDavDelete({ server, user, password, uid }) {
  const found = await calDavFind({ server, user, password, uid });
  singleEvent(found.data);
  try { await getText(found.href, { method: 'DELETE', headers: { Authorization: found.auth, ...(found.etag ? { 'If-Match': found.etag } : {}) } }); }
  catch (e) { throw stale(e); }
}

module.exports = { parseIcs, syncIcs, syncCalDav, windowRange, calDavCalendars, calDavCreate, calDavUpdate, calDavDelete };
