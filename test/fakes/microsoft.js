// Fake Microsoft login + Graph on 3995 for the UI test (accepts any client id of the right shape).
const http = require('http');
let pending = 3; let rt = 1;
const now = Date.parse('2026-11-30T09:00:00Z');
const msgs = [
  { id: 'm1', subject: 'Réservation Lisbonne confirmée', receivedDateTime: new Date(now - 3600e3).toISOString(), from: { emailAddress: { name: 'TAP', address: 'resa@flytap.com' } }, toRecipients: [], body: { content: 'Vol Lyon → Lisbonne le 12 décembre à 7h05. Siège 14A.' }, parentFolderId: 'INBOX' },
  { id: 'm2', subject: 'Votre colis', receivedDateTime: new Date(now - 7200e3).toISOString(), from: { emailAddress: { name: 'La Poste', address: 'colis@laposte.fr' } }, toRecipients: [], body: { content: 'Votre colis arrive demain.' }, parentFolderId: 'INBOX' },
];
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const u = new URL(req.url, 'http://x'); const f = Object.fromEntries(new URLSearchParams(b));
    if (u.pathname.endsWith('/devicecode')) return json(res, 200, { device_code: 'd', user_code: 'KQ7P-M2XA', verification_uri: 'http://127.0.0.1:3995/link', expires_in: 900, interval: 1 });
    if (u.pathname.endsWith('/token')) {
      if (f.grant_type.endsWith('device_code')) return pending-- > 0 ? json(res, 400, { error: 'authorization_pending' }) : json(res, 200, { access_token: 'a', refresh_token: 'r1' });
      rt++; return json(res, 200, { access_token: 'a', refresh_token: 'r' + rt });
    }
    if (u.pathname === '/link') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<h1>Faux Microsoft : page de saisie du code</h1>'); }
    const p = u.pathname.replace('/v1.0', '');
    if (p === '/me') return json(res, 200, { mail: 'moi@hotmail.fr' });
    if (p.startsWith('/me/mailFolders/')) return json(res, 200, { id: p.split('/').pop().toUpperCase() });
    if (p === '/me/messages') return u.searchParams.get('$count') ? json(res, 200, { '@odata.count': 2, value: [] }) : json(res, 200, { value: u.searchParams.get('$filter') ? [] : msgs });
    if (p === '/me/calendars') return json(res, 200, { value: [{ id: 'c', name: 'Calendrier' }] });
    if (p.endsWith('/calendarView')) return json(res, 200, { value: [{ id: 'e', subject: 'Vol pour Lisbonne', start: { dateTime: '2026-12-12T06:05:00' }, end: { dateTime: '2026-12-12T08:00:00' }, location: { displayName: 'Aéroport Lyon' } }] });
    json(res, 404, {});
  });
}).listen(3995, '127.0.0.1', () => console.log('fake microsoft up'));
