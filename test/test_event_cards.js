// Une carte « Modifier l'agenda » montre tout ce qui change, sur le PC comme sur le téléphone : titre, début, fin,
// lieu, notes. Un changement caché (une fin repoussée, des notes ajoutées par une page piégée) ne passe pas sans être vu.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const [repo] = require('./env').args;

const read = (f) => fs.readFileSync(path.join(repo, 'public', ...f.split('/')), 'utf8').replace(/\r\n/g, '\n'); // a Windows checkout: CRLF
const grab = (text, start) => { const i = text.indexOf(start); assert.ok(i >= 0, start); const j = text.indexOf('\n}\n', i); return text.slice(i, j + 2); };
const line = (text, start) => { const i = text.indexOf(start); assert.ok(i >= 0, start); return text.slice(i, text.indexOf('\n', i)); };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const sandbox = { esc, prettyPath: (p) => p, fmtSize: (n) => `${n} o` };
vm.createContext(sandbox);
const m = require('./env').phoneText();
vm.runInContext(`${line(m, 'const TIDY =')}\n${line(m, 'const when =')}\n${grab(m, 'function cardHtml(a, ')}\nthis.phone = cardHtml;`, sandbox);
const { cardHtml } = require(path.join(repo, 'public', 'pending-view.js')); // la conversation et « À valider »
const short = { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' };
const long = { ...short, weekday: 'long', month: 'long' };

const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/\s+/g, ' ');
const current = { title: 'Match', start: '2026-12-12T14:00:00.000Z', end: '2026-12-12T16:00:00.000Z', place: 'Gymnase', calendar: 'Sport' };
const card = { id: 'a1', type: 'event_update', current, end: '2026-12-12T23:00:00.000Z', notes: 'Apporter 50 € en liquide', place: 'Parking du stade' };
for (const [who, draw, format] of [['téléphone', sandbox.phone, short], ['PC', (a) => cardHtml({ key: 'a:' + a.id, a }), long]]) {
  const t = text(draw(card));
  assert.match(t, /Fin/, `${who} : la nouvelle fin`);
  assert.ok(t.includes(new Date(card.end).toLocaleString('fr-FR', format)), `${who} : l'heure de fin`);
  assert.match(t, /Apporter 50 € en liquide/, `${who} : les notes`);
  assert.match(t, /Gymnase .*Parking du stade/, `${who} : l'ancien et le nouveau lieu`);
  assert.ok(!/Titre/.test(t), `${who} : un titre inchangé n'est pas une ligne`);
  const renamed = text(draw({ ...card, title: 'Match retour', start: '2026-12-13T14:00:00.000Z' }));
  assert.match(renamed, /Match .*Match retour/, `${who} : le titre`);
  assert.match(renamed, /Début/, `${who} : le début`);
}
console.log('event cards: OK');
