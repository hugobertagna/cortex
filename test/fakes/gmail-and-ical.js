// Fake Gmail (IMAP on 3993) + fake Google Calendar iCal link (HTTP on 3994) for UI tests.
const http = require('http');
const hoodiecrow = require('../env').hoodiecrow();
const raw = (from, subject, body, d) => Buffer.from(`From: ${from}\r\nTo: moi@example.com\r\nSubject: =?UTF-8?B?${Buffer.from(subject).toString('base64')}?=\r\nDate: ${new Date(d).toUTCString()}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${body}`, 'utf8').toString('binary');
const msgs = [
  raw('Amazon <commandes@amazon.fr>', 'Votre commande Raspberry Pi 5 a été expédiée', 'Bonjour,\nVotre Raspberry Pi 5 8 Go est en route. Livraison prévue jeudi 3 décembre.\nSuivi : https://amazon.fr/suivi', '2026-11-28T10:00:00Z'),
  raw('Free <factures@free.fr>', 'Votre facture Freebox de novembre', 'Montant : 29,99 €\nPrélèvement le 5 décembre.', '2026-11-02T10:00:00Z'),
  raw('Hugo <hugo@example.com>', 'Démo Cortex jeudi', 'Salut, on fait la démo de Cortex jeudi à 14h ? Montre la recherche par le sens.', '2026-11-29T18:00:00Z'),
].map((r) => ({ raw: r }));
hoodiecrow({ plugins: ['SPECIAL-USE', 'X-GM-EXT-1'], storage: { INBOX: { messages: [] }, '': { separator: '/', folders: { '[Gmail]': { flags: ['\\Noselect'], folders: { 'All Mail': { 'special-use': '\\All', messages: msgs } } } } } } }).listen(3993, '127.0.0.1');
const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0',
  'BEGIN:VEVENT', 'UID:demo@g', 'DTSTART:20261203T130000Z', 'DTEND:20261203T140000Z', 'SUMMARY:Démo Cortex avec Hugo', 'LOCATION:Bureau', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:dent@g', 'DTSTART:20261203T160000Z', 'DTEND:20261203T163000Z', 'SUMMARY:Dentiste', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:sport@g', 'DTSTART:20261102T180000Z', 'DTEND:20261102T190000Z', 'RRULE:FREQ=WEEKLY;COUNT=8', 'SUMMARY:Escalade', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:noel@g', 'DTSTART;VALUE=DATE:20261224', 'DTEND;VALUE=DATE:20261226', 'SUMMARY:Noël en famille', 'END:VEVENT',
  'END:VCALENDAR'].join('\r\n');
http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/calendar' }); res.end(ics); }).listen(3994, '127.0.0.1');
console.log('fake services up');
