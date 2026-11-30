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
  const push = (ev, start, end) => {
    const s = start.toJSDate();
    const e = end ? end.toJSDate() : null;
    if ((e || s) < range.from || s > range.to) return;
    out.push({
      uid: ev.uid, start: s.toISOString(), end: e ? e.toISOString() : null, allDay: start.isDate,
      summary: ev.summary || '', location: ev.location || '', description: String(ev.description || '').slice(0, 2000), calendar: name,
    });
  };
  for (const ev of masters.values()) {
    try {
      if (!ev.isRecurring()) { push(ev, ev.startDate, ev.endDate); continue; }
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

async function syncCalDav({ server = 'https://caldav.icloud.com/', user, password, range = windowRange() }) {
  const auth = 'Basic ' + Buffer.from(`${user}:${password}`).toString('base64');
  const abs = (href, base) => new URL(href, base).toString();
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
  // 4. events of each calendar in the window (recurrences expanded here)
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

module.exports = { parseIcs, syncIcs, syncCalDav, windowRange };
