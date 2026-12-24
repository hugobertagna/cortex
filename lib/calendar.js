// Calendars, read-only: an iCal link (Google Calendar "secret address", Outlook "published calendar")
// or CalDAV (iCloud, with an app-specific password). Recurring events are expanded over a window
// (1 year back, 1 year ahead) with ical.js; time zones come from the calendar's own VTIMEZONEs.
'use strict';
const crypto = require('crypto');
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
  // recurring: one time of a series; recurrenceId (the time it stands for in the series) lets Cortex change this time only
  const push = (ev, start, end, recurring = true, recurrenceId = null) => {
    const s = start.toJSDate();
    const e = end ? end.toJSDate() : null;
    if ((e || s) < range.from || s > range.to) return;
    out.push({
      uid: ev.uid, start: s.toISOString(), end: e ? e.toISOString() : null, allDay: start.isDate,
      summary: ev.summary || '', location: ev.location || '', description: String(ev.description || '').slice(0, 2000), calendar: name,
      ...(recurring ? { recurring: true } : {}), ...(recurrenceId ? { recurrenceId: recurrenceId.toJSDate().toISOString() } : {}),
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
        push(occ.item, occ.startDate, occ.endDate, true, occ.recurrenceId);
      }
    } catch (e) { /* one broken event never stops the calendar */ }
  }
  // orphan exceptions (their series is outside the feed): keep them as single events
  for (const ex of exceptions) if (!masters.has(ex.uid)) push(ex, ex.startDate, ex.endDate, true, ex.recurrenceId);
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

async function getText(url, opts = {}) {
  const res = await require('./net').netFetch(url, { ...opts, redirect: opts.redirect || 'follow', signal: AbortSignal.timeout(60000) });
  // CalDAV (manual): a redirect is followed by authed(), which checks where the password would go
  if (opts.redirect === 'manual' && [301, 302, 303, 307, 308].includes(res.status) && res.headers.get('location')) return { redirect: new URL(res.headers.get('location'), url).toString(), status: res.status };
  // code 'auth' / 'gone': a new password or link repairs it (« Changer… » of the Accounts window)
  if (res.status === 401 || res.status === 403) throw Object.assign(new Error('Accès refusé (identifiants ou lien privé incorrects)'), { status: res.status, code: 'auth' });
  const method = opts.method || 'GET';
  if ((res.status === 404 || res.status === 410) && method === 'GET') throw Object.assign(new Error("Ce lien d'agenda ne marche plus (il a peut-être été changé ou dépublié) : copie le nouveau lien depuis ton agenda."), { status: res.status, code: 'gone' });
  if ((res.status === 404 || res.status === 410) && (method === 'PUT' || method === 'DELETE')) throw Object.assign(new Error("Événement introuvable dans l'agenda : il a peut-être déjà été supprimé."), { status: res.status });
  // code 'busy': a passing failure of the server, the next sync may work (told on the home page after 2 h only)
  if (res.status === 429) throw Object.assign(new Error("Le serveur d'agenda reçoit trop de demandes en ce moment : réessaie un peu plus tard."), { status: res.status, code: 'busy' });
  if (!res.ok && res.status !== 207) throw Object.assign(new Error(`Le serveur d'agenda répond ${res.status}${res.status >= 500 ? ' (erreur de son côté)' : ''}`), { status: res.status, code: res.status >= 500 ? 'busy' : undefined });
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new Error('Agenda trop gros');
  return { text, url: res.url || url };
}

// ---------- iCal link ----------
async function syncIcs({ url, label }) {
  const u = String(url).trim().replace(/^webcals?:\/\//i, 'https://');
  if (!/^https:\/\//i.test(u) && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/i.test(u)) throw new Error('Le lien doit commencer par https:// ou webcal://'); // http only for local tests
  const { text } = await getText(u, { headers: { Accept: 'text/calendar, */*' } });
  if (!/BEGIN:VCALENDAR/i.test(text)) throw Object.assign(new Error("Ce lien ne renvoie pas un agenda iCal (copie bien l'adresse au format iCal)"), { code: 'gone' });
  return parseIcs(text, label || undefined);
}

// ---------- CalDAV (iCloud) ----------
const tag = (name) => `(?:[\\w-]+:)?${name}`;
const blocks = (xml, name) => [...xml.matchAll(new RegExp(`<${tag(name)}\\b[^>]*>([\\s\\S]*?)<\\/${tag(name)}>`, 'gi'))].map((m) => m[1]);
const first = (xml, name) => blocks(xml, name)[0];
const hrefIn = (xml, name) => { const b = first(xml, name); return b ? (first(b, 'href') || '').trim() : null; };
const xmlText = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#13;/g, '\r').replace(/&amp;/g, '&');

// ---------- where the CalDAV password may go ----------
// The account's server in https (http only on this PC, for the tests). The password (Basic) is sent to that server, or
// to another host of the same site in https (iCloud: caldav.icloud.com gives the calendars on p42-caldav.icloud.com);
// never to another site named by a reply (an href) or a redirect.
const loopback = (u) => u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
function davServer(server) {
  let u;
  try { u = new URL(String(server || 'https://caldav.icloud.com/')); } catch { throw new Error('Adresse du serveur CalDAV invalide'); }
  if (u.username || u.password) throw new Error('Adresse du serveur CalDAV invalide');
  if (u.protocol !== 'https:' && !loopback(u)) throw new Error('Le serveur CalDAV doit être en https:// (le mot de passe ne voyage jamais en clair)');
  return u;
}
// the site of a host name: icloud.com for p42-caldav.icloud.com, example.co.uk for dav.example.co.uk
function siteOf(host) {
  const parts = String(host).toLowerCase().split('.');
  if (parts.length <= 2 || /^\d+$/.test(parts[parts.length - 1]) || host.startsWith('[')) return String(host).toLowerCase();
  const tld = parts[parts.length - 1]; const sld = parts[parts.length - 2];
  const n = tld.length === 2 && /^(co|com|org|net|gov|ac|edu|ne|or|go|gv|nom|ltd|plc)$/.test(sld) ? 3 : 2;
  return parts.slice(-n).join('.');
}
function davAuth(server, user, password) {
  const u = davServer(server);
  return { header: 'Basic ' + Buffer.from(`${user}:${password}`).toString('base64'), origin: u.origin, site: siteOf(u.hostname) };
}
function authOk(url, auth) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.username || u.password) return false;
  if (u.origin === auth.origin) return true;
  return u.protocol === 'https:' && siteOf(u.hostname) === auth.site;
}
const OTHER_SITE = "Le serveur d'agenda renvoie vers un autre site : Cortex n'y envoie pas ton mot de passe.";
// a request with the account's password, redirects followed here (at most 5), each one checked
async function authed(url, opts, auth) {
  let at = url;
  for (let hop = 0; hop <= 5; hop++) {
    if (!authOk(at, auth)) throw Object.assign(new Error(OTHER_SITE), { code: 'auth' });
    const r = await getText(at, { ...opts, headers: { ...(opts.headers || {}), Authorization: auth.header }, redirect: 'manual' });
    if (!r.redirect) return r;
    at = r.redirect;
  }
  throw new Error("Le serveur d'agenda renvoie trop de fois ailleurs");
}

async function dav(url, method, body, auth, depth) {
  return authed(url, {
    method,
    headers: { 'Content-Type': 'application/xml; charset=utf-8', Depth: String(depth), Accept: 'application/xml, text/xml' },
    body,
  }, auth);
}

const abs = (href, base) => new URL(href, base).toString();

// the account's calendars that hold events: [{ href, name }]
async function calDavCalendars({ server = 'https://caldav.icloud.com/', user, password }) {
  const auth = davAuth(server, user, password); // https only; the password never goes to another site
  // 1. who am I
  let r = await dav(server, 'PROPFIND', '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>', auth, 0);
  const principal = hrefIn(r.text, 'current-user-principal');
  if (!principal) throw Object.assign(new Error('Compte CalDAV introuvable (identifiant ou mot de passe pour app incorrect ?)'), { code: 'auth' });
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
  return { events: events.sort((a, b) => a.start.localeCompare(b.start)), calendars: calendars.map((c) => c.name), list: calendars.map((c) => ({ id: c.href, name: c.name || 'iCloud' })) };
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
  await authed(href, { method: 'PUT', headers: { ...ICS, 'If-None-Match': '*' }, body: ics }, auth);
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
  // iCloud ne répond rien à la recherche par UID : les événements des calendriers lus comme pour la synchronisation
  // (requête par dates, qu'il comprend), et celui qui porte ce UID
  const fmt = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const from = new Date(Date.now() - 2 * 365 * 864e5); const to = new Date(Date.now() + 3 * 365 * 864e5);
  const q2 = `<?xml version="1.0"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${fmt(from)}" end="${fmt(to)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
  const want = String(uid).trim();
  for (const cal of calendars) {
    let res;
    try { res = await dav(cal.href, 'REPORT', q2, auth, 1); } catch { continue; }
    for (const resp of blocks(res.text, 'response')) {
      const data = first(resp, 'calendar-data');
      if (!data) continue;
      const ics = xmlText(data).replace(/\r?\n[ \t]/g, ''); // lignes repliées dépliées
      if (!ics.split(/\r?\n/).some((l) => /^UID[;:]/i.test(l) && l.slice(l.indexOf(':') + 1).trim() === want)) continue;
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

// One time of a series, by the instant it stands for (recurrenceId, as parseIcs gives it):
// { master, exception, time } — exception: the VEVENT that already replaces it, if any; time: an ICAL.Time
// in the series' own time zone. Found again by walking the series, as parseIcs did.
function occurrenceOf(root, recurrenceId) {
  for (const tz of root.getAllSubcomponents('vtimezone')) { try { ICAL.TimezoneService.register(tz); } catch { /* known zone */ } }
  const want = new Date(recurrenceId).getTime();
  const events = root.getAllSubcomponents('vevent');
  const master = events.find((v) => !v.hasProperty('recurrence-id')) || null;
  const exception = events.find((v) => v.hasProperty('recurrence-id') && v.getFirstPropertyValue('recurrence-id').toJSDate().getTime() === want) || null;
  if (master && (master.hasProperty('rrule') || master.hasProperty('rdate'))) {
    const it = new ICAL.Event(master).iterator();
    let t; let n = 0;
    while ((t = it.next()) && n++ < 20000) {
      const ms = t.toJSDate().getTime();
      if (ms === want) return { master, exception, time: t };
      if (ms > want) break;
    }
  }
  if (exception) return { master, exception, time: exception.getFirstPropertyValue('recurrence-id') };
  throw new Error("Cette fois de l'événement est introuvable dans ton agenda : relance la synchronisation, puis réessaie.");
}

// what an event holds, without what a server or a device writes by itself: the same before and after = nobody changed it
const NOISE = /^(?:DTSTAMP|LAST-MODIFIED|CREATED|SEQUENCE|PRODID|CALSCALE|METHOD|VERSION|X-[^:;]*)[:;]/i;
const icsPrint = (data) => crypto.createHash('sha256').update(data.replace(/\r?\n[ \t]/g, '').split(/\r?\n/).filter((l) => l.trim() && !NOISE.test(l)).sort().join('\n')).digest('hex');
const CHANGED = () => Object.assign(new Error('Cet événement a changé depuis (sur un autre appareil ?) : Cortex n\'y touche pas.'), { status: 409, code: 'changed' });

/** An event as the service has it now: { title, start, end, allDay, place, guests, recurring, print, raw } (raw: what calDavRestore gives back). */
async function calDavPeek({ server, user, password, uid }) {
  const { data } = await calDavFind({ server, user, password, uid });
  const root = new ICAL.Component(ICAL.parse(data));
  for (const tz of root.getAllSubcomponents('vtimezone')) { try { ICAL.TimezoneService.register(tz); } catch { /* known zone */ } }
  const all = root.getAllSubcomponents('vevent');
  const v = all[0]; const e = new ICAL.Event(v);
  return {
    title: e.summary || '', start: e.startDate.toJSDate().toISOString(), end: e.endDate ? e.endDate.toJSDate().toISOString() : null, allDay: e.startDate.isDate, place: e.location || '',
    guests: all.some((x) => x.hasProperty('attendee')), recurring: all.length > 1 || v.hasProperty('rrule') || v.hasProperty('rdate') || v.hasProperty('recurrence-id'), print: icsPrint(data), raw: data,
  };
}
/** The event as it was (before: the raw of calDavPeek), or gone (before: null); only while it is still as `print` says. */
async function calDavRestore({ server, user, password, uid, print, before }) {
  const found = await calDavFind({ server, user, password, uid });
  if (icsPrint(found.data) !== print) throw CHANGED();
  const match = found.etag ? { 'If-Match': found.etag } : {};
  try { await authed(found.href, before === null ? { method: 'DELETE', headers: match } : { method: 'PUT', headers: { ...ICS, ...match }, body: before }, found.auth); }
  catch (e) { throw e.status === 412 ? CHANGED() : e; }
}

// changes: { title, start, end, allDay, place, notes } (ISO dates), only the given fields change; expect: the print
// (calDavPeek) the event must still have, else nothing is written.
// recurrenceId: one time of a series changes (an exception is written next to the series), never the others
async function calDavUpdate({ server, user, password, uid, recurrenceId, changes, expect = null }) {
  const found = await calDavFind({ server, user, password, uid });
  if (expect && icsPrint(found.data) !== expect) throw CHANGED();
  let root; let vevent;
  if (recurrenceId) {
    root = new ICAL.Component(ICAL.parse(found.data));
    const occ = occurrenceOf(root, recurrenceId);
    vevent = occ.exception;
    if (!vevent) { // this time becomes an exception: a copy of the series at this time, without its rule
      vevent = new ICAL.Component(JSON.parse(JSON.stringify(occ.master.toJSON()))); // a real copy: toJSON gives the series' own arrays
      for (const p of ['rrule', 'rdate', 'exdate', 'exrule', 'duration']) vevent.removeAllProperties(p);
      const series = new ICAL.Event(occ.master);
      const ex = new ICAL.Event(vevent);
      const end = occ.time.clone();
      end.addDuration(series.duration);
      ex.recurrenceId = occ.time.clone();
      ex.startDate = occ.time.clone();
      ex.endDate = end;
      // a zone ical.js does not know reads as floating: the exception keeps the series' TZID (as the EXDATE does)
      const tzid = occ.time.zone === ICAL.Timezone.localTimezone && occ.master.getFirstProperty('dtstart')?.getParameter('tzid');
      if (tzid) for (const p of ['recurrence-id', 'dtstart', 'dtend']) vevent.getFirstProperty(p)?.setParameter('tzid', tzid);
      root.addSubcomponent(vevent);
    }
  } else ({ root, vevent } = singleEvent(found.data));
  // the new time is written in UTC: the property loses the time zone (or the "whole day") it had
  const setTime = (name, iso) => {
    const prop = vevent.getFirstProperty(name) || vevent.addProperty(new ICAL.Property(name));
    prop.removeParameter('tzid');
    const d = new Date(iso);
    if (changes.allDay) prop.resetType('date');
    prop.setValue(changes.allDay ? new ICAL.Time({ year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), isDate: true }) : ICAL.Time.fromJSDate(d, true));
  };
  if (changes.title !== undefined) vevent.updatePropertyWithValue('summary', changes.title);
  if (changes.start) setTime('dtstart', changes.start);
  if (changes.end) { vevent.removeAllProperties('duration'); setTime('dtend', changes.end); }
  if (changes.place !== undefined) vevent.updatePropertyWithValue('location', changes.place);
  if (changes.notes !== undefined) vevent.updatePropertyWithValue('description', changes.notes);
  vevent.updatePropertyWithValue('sequence', Number(vevent.getFirstPropertyValue('sequence') || 0) + 1);
  vevent.updatePropertyWithValue('last-modified', ICAL.Time.fromJSDate(new Date(), true));
  try { await authed(found.href, { method: 'PUT', headers: { ...ICS, ...(found.etag ? { 'If-Match': found.etag } : {}) }, body: root.toString() }, found.auth); }
  catch (e) { throw stale(e); }
}

// recurrenceId: only this time of the series goes (EXDATE in the series, written back: never a DELETE of the series)
async function calDavDelete({ server, user, password, uid, recurrenceId }) {
  const found = await calDavFind({ server, user, password, uid });
  if (recurrenceId) {
    const root = new ICAL.Component(ICAL.parse(found.data));
    const occ = occurrenceOf(root, recurrenceId);
    if (!occ.master) throw new Error('Cette fois appartient à une série que Cortex ne voit pas : supprime-la dans ton agenda.');
    if (occ.exception) root.removeSubcomponent(occ.exception);
    const ex = new ICAL.Property('exdate');
    ex.setValue(occ.time.clone());
    // the zone of this time itself (an RDATE may have its own), none for UTC; a floating time keeps the series' one
    const z = occ.time.zone;
    const tzid = occ.time.isDate || z === ICAL.Timezone.utcTimezone ? null
      : z && z !== ICAL.Timezone.localTimezone && z.tzid ? z.tzid : occ.master.getFirstProperty('dtstart')?.getParameter('tzid');
    if (tzid) ex.setParameter('tzid', tzid);
    occ.master.addProperty(ex);
    occ.master.updatePropertyWithValue('sequence', Number(occ.master.getFirstPropertyValue('sequence') || 0) + 1);
    try { await authed(found.href, { method: 'PUT', headers: { ...ICS, ...(found.etag ? { 'If-Match': found.etag } : {}) }, body: root.toString() }, found.auth); }
    catch (e) { throw stale(e); }
    return;
  }
  singleEvent(found.data);
  try { await authed(found.href, { method: 'DELETE', headers: { ...(found.etag ? { 'If-Match': found.etag } : {}) } }, found.auth); }
  catch (e) { throw stale(e); }
}

module.exports = { parseIcs, syncIcs, syncCalDav, windowRange, calDavCalendars, calDavCreate, calDavUpdate, calDavDelete, calDavPeek, calDavRestore, CHANGED, davServer, siteOf, authOk };
