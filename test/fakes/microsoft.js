// Fake Microsoft login + Graph on 3995 (or FAKE_MS_PORT) for the UI test (accepts any client id of the right shape).
// The first mail has attachments: a text, a CSV, an inline logo (never listed) and an attached mail (never listed).
const http = require('http');
const PORT = Number(process.env.FAKE_MS_PORT) || 3995;
let pending = 3; let rt = 1;
const now = Date.parse('2026-11-30T09:00:00Z');
const file = (id, name, contentType, text, extra = {}) => ({ '@odata.type': '#microsoft.graph.fileAttachment', id, name, contentType, size: Buffer.byteLength(text) + 180, isInline: false, bytes: Buffer.from(text), ...extra });
const msgs = [
  { id: 'm1', internetMessageId: '<m1@flytap.com>', subject: 'Réservation Lisbonne confirmée', receivedDateTime: new Date(now - 3600e3).toISOString(), from: { emailAddress: { name: 'TAP', address: 'resa@flytap.com' } }, toRecipients: [], body: { content: 'Vol Lyon → Lisbonne le 12 décembre à 7h05. Siège 14A. Ta carte d\'embarquement est jointe.' }, parentFolderId: 'INBOX', hasAttachments: true,
    attachments: [
      file('a1', 'Carte embarquement.txt', 'text/plain', 'TAP Air Portugal\nVol TP 481 Lyon → Lisbonne\n12 décembre, embarquement 6h35, porte B12, siège 14A.'),
      file('a2', 'Facture.csv', 'text/csv', 'Poste;Montant\nVol;189,00\nBagage;35,00'),
      file('a3', 'logo.png', 'image/png', '\x89PNG', { isInline: true }),
      { '@odata.type': '#microsoft.graph.itemAttachment', id: 'a4', name: 'Conditions', size: 4000, isInline: false },
    ] },
  { id: 'm2', internetMessageId: '<m2@laposte.fr>', subject: 'Votre colis', receivedDateTime: new Date(now - 7200e3).toISOString(), from: { emailAddress: { name: 'La Poste', address: 'colis@laposte.fr' } }, toRecipients: [], body: { content: 'Votre colis arrive demain.' }, parentFolderId: 'INBOX', hasAttachments: false, attachments: [] },
];
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const u = new URL(req.url, 'http://x'); const f = Object.fromEntries(new URLSearchParams(b));
    if (u.pathname.endsWith('/devicecode')) return json(res, 200, { device_code: 'd', user_code: 'KQ7P-M2XA', verification_uri: `http://127.0.0.1:${PORT}/link`, expires_in: 900, interval: 1 });
    if (u.pathname.endsWith('/token')) {
      if (f.grant_type.endsWith('device_code')) return pending-- > 0 ? json(res, 400, { error: 'authorization_pending' }) : json(res, 200, { access_token: 'a', refresh_token: 'r1' });
      rt++; return json(res, 200, { access_token: 'a', refresh_token: 'r' + rt });
    }
    if (u.pathname === '/link') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<h1>Faux Microsoft : page de saisie du code</h1>'); }
    const p = decodeURIComponent(u.pathname.replace('/v1.0', ''));
    const flt = u.searchParams.get('$filter') || '';
    if (p === '/me') return json(res, 200, { mail: 'moi@hotmail.fr' });
    if (p.startsWith('/me/mailFolders/')) return json(res, 200, { id: p.split('/').pop().toUpperCase() });
    if (p === '/me/messages') {
      if (u.searchParams.get('$count')) return json(res, 200, { '@odata.count': 2, value: [] });
      const mid = (flt.match(/internetMessageId eq '(.*)'$/) || [])[1];
      if (mid) return json(res, 200, { value: msgs.filter((m) => m.internetMessageId === mid).map((m) => ({ id: m.id, parentFolderId: m.parentFolderId, receivedDateTime: m.receivedDateTime })) });
      if (/hasAttachments eq true/.test(flt)) return json(res, 200, { value: msgs.filter((m) => m.hasAttachments).map((m) => ({ id: m.id, receivedDateTime: m.receivedDateTime, internetMessageId: m.internetMessageId, parentFolderId: m.parentFolderId })) });
      return json(res, 200, { value: flt ? [] : msgs.map(({ attachments, ...m }) => m) });
    }
    let m = p.match(/^\/me\/messages\/([^/]+)\/attachments$/);
    if (m) return json(res, 200, { value: (msgs.find((x) => x.id === m[1])?.attachments || []).map(({ bytes, ...a }) => a) }); // never contentBytes: Cortex asks $select
    m = p.match(/^\/me\/messages\/([^/]+)\/attachments\/([^/]+)\/\$value$/);
    if (m) {
      const a = msgs.find((x) => x.id === m[1])?.attachments.find((x) => x.id === m[2]);
      if (!a) return json(res, 404, { error: { message: 'not found' } });
      res.writeHead(200, { 'Content-Type': a.contentType }); return res.end(a.bytes);
    }
    if (p === '/me/calendars') return json(res, 200, { value: [{ id: 'c', name: 'Calendrier' }] });
    if (p.endsWith('/calendarView')) return json(res, 200, { value: [{ id: 'e', subject: 'Vol pour Lisbonne', start: { dateTime: '2026-12-12T06:05:00' }, end: { dateTime: '2026-12-12T08:00:00' }, location: { displayName: 'Aéroport Lyon' } }] });
    json(res, 404, {});
  });
}).listen(PORT, '127.0.0.1', () => console.log('fake microsoft up on ' + PORT));
