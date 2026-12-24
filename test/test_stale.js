// Les cartes que plus rien n'attend (lib/stale.js) : la date est passée, ou la même chose a été faite autrement. Elles
// quittent « À valider » ; dans le doute, une carte reste.
const assert = require('assert');
const [repo] = require('./env').args;
const { stale } = require(repo + '/lib/stale');
const { Actions } = require(repo + '/lib/actions');
const NOW = new Date(2026, 11, 24, 18, 0).getTime();
const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).toISOString();
const MIN = 60e3;
let n = 0;
const is = (what, a, world, want) => { n++; const why = stale({ id: 'a', chatId: 'c', at: NOW - 60 * MIN, turn: 1, ...a }, { now: NOW, events: [], tasks: [], mails: [], done: [], cards: [], ...world }); assert.strictEqual(Boolean(why), want, `${what} : ${why}`); };
const goes = (what, a, w = {}) => is(what, a, w, true);
const stays = (what, a, w = {}) => is(what, a, w, false);
const ev = (o) => ({ summary: 'Dentiste', start: at(28, 10), end: at(28, 11), uid: 'u1', account: 'ic', ...o });

// la date
const past = { type: 'event', title: 'Dentiste', start: at(24, 17, 10), end: at(24, 17, 40) };
goes('rendez-vous fini', past);
stays('rendez-vous en cours', { ...past, end: at(24, 19) });
stays('demandé alors qu\'il était déjà passé', { ...past, start: at(20, 10), end: at(20, 11) });
goes('événement à supprimer, fini', { type: 'event_delete', uid: 'u1', accountId: 'ic', current: { title: 'Dentiste', ...past } }, { events: [ev()] });
stays('déplacer vers plus tard', { type: 'event_update', uid: 'u1', accountId: 'ic', start: at(29, 10), current: { title: 'Dentiste', start: at(24, 17, 10), end: at(24, 17, 40) } }, { events: [ev()] });

// l'agenda dit déjà ce que la carte demande
const dent = { type: 'event', title: 'Dentiste', start: at(28, 10), end: at(28, 11) };
goes('déjà dans l\'agenda', dent, { events: [ev({ summary: 'RDV dentiste' })] });
stays('une autre heure', dent, { events: [ev({ start: at(28, 14) })] });
stays('un autre titre à la même heure', dent, { events: [ev({ summary: 'Cours de maths' })] });
stays('un seul mot en commun', { ...dent, title: 'Cours de maths' }, { events: [ev({ summary: "Cours d'anglais" })] });
goes('toute la journée', { ...dent, allDay: true, start: at(28, 0), end: at(29, 0) }, { events: [ev({ allDay: true, start: '2026-12-28', end: '2026-12-29' })] });
const move = { type: 'event_update', uid: 'u1', accountId: 'ic', start: at(29, 10), end: at(29, 11), current: { title: 'Dentiste', start: at(28, 10), end: at(28, 11) } };
goes('déjà déplacé', move, { events: [ev({ start: at(29, 10), end: at(29, 11) })] });
stays('pas encore déplacé', move, { events: [ev()] });
goes('plus dans l\'agenda', move, { events: [ev({ uid: 'u2' })] });
stays('agenda pas lu : on ne conclut rien', move, { events: [ev({ uid: 'u2', account: 'go' })] });
const del = { type: 'event_delete', uid: 'u1', accountId: 'ic', current: { title: 'Dentiste', start: at(28, 10), end: at(28, 11) } };
goes('déjà supprimé', del, { events: [ev({ uid: 'u2' })] });
stays('pas encore supprimé', del, { events: [ev()] });

// un mail
const mail = { type: 'mail', to: 'paul@exemple.fr', subject: 'Pour samedi' };
const sent = (o) => ({ type: 'mail', at: NOW - MIN, turn: 2, to: 'Paul@exemple.fr', subject: 'pour samedi', ...o });
goes('envoyé par une autre carte', mail, { done: [sent()] });
stays('envoyé avant la carte', mail, { done: [sent({ at: NOW - 90 * MIN })] });
stays('à quelqu\'un d\'autre', mail, { done: [sent({ to: 'lea@exemple.fr' })] });
stays('un autre objet', mail, { done: [sent({ subject: 'Facture' })] });
goes('répondu depuis l\'écran Mails', { ...mail, replyTo: 'Mail/1', subject: 'Re: Facture' }, { done: [sent({ replyTo: 'Mail/1', subject: 'Re: Facture !' })] });
goes('répondu depuis sa boîte', { ...mail, subject: 'Re: Facture' }, { mails: [{ date: at(24, 17, 30), subject: 'RE: Facture', addresses: ['paul@exemple.fr'] }] });
stays('écrit avant la carte depuis sa boîte', { ...mail, subject: 'Re: Facture' }, { mails: [{ date: at(23, 17), subject: 'RE: Facture', addresses: ['paul@exemple.fr'] }] });

// la même demande refaite dans la conversation
const redo = { type: 'event', chatId: 'c', turn: 2, at: NOW - MIN, title: 'Dentiste', start: at(28, 15) };
goes('« plutôt à 15 h », fait', dent, { done: [redo] });
goes('« plutôt à 15 h », une nouvelle carte', dent, { cards: [{ ...redo, id: 'b' }] });
stays('deux demandés dans le même message', dent, { done: [{ ...redo, turn: 1 }], cards: [{ ...redo, id: 'b', turn: 1 }] });
stays('« ajoute aussi… »', dent, { done: [{ ...redo, more: true }] });
stays('dans une autre conversation', dent, { done: [{ ...redo, chatId: 'd' }] });
stays('un autre jour', dent, { done: [{ ...redo, start: at(29, 15) }] });
goes('la même note', { type: 'note', title: 'Courses de Noël' }, { done: [{ type: 'note', chatId: 'c', turn: 2, at: NOW, title: 'Courses de noël' }] });
stays('un autre ajout à la même note', { type: 'note_add', note: 'Courses', body: '- lait' }, { done: [{ type: 'note_add', chatId: 'c', turn: 2, at: NOW, note: 'Courses', body: '- pain' }] });
goes('le même ajout', { type: 'note_add', note: 'Courses', body: '- lait' }, { done: [{ type: 'note_add', chatId: 'c', turn: 2, at: NOW, note: 'Courses', body: '- Lait' }] });

// une tâche, des mails à ranger
goes('la tâche est dans la liste', { type: 'task', text: 'Appeler la mairie' }, { tasks: [{ text: 'appeler la mairie', done: false }] });
goes('faite depuis', { type: 'task', text: 'Appeler la mairie' }, { tasks: [{ text: 'Appeler la mairie', done: true, doneAt: '2026-12-24' }] });
stays('faite il y a un mois', { type: 'task', text: 'Appeler la mairie' }, { tasks: [{ text: 'Appeler la mairie', done: true, doneAt: '2026-11-24' }] });
goes('mails déjà partis', { type: 'mail_tidy', op: 'trash', items: [{ id: 'Mail/1' }] }, { mailOf: () => null });
goes('mails déjà archivés', { type: 'mail_tidy', op: 'archive', items: [{ id: 'Mail/1' }] }, { mailOf: () => ({ archived: true }) });
stays('il en reste un', { type: 'mail_tidy', op: 'archive', items: [{ id: 'Mail/1' }, { id: 'Mail/2' }] }, { mailOf: (id) => ({ archived: id === 'Mail/1' }) });

// la liste des cartes : la carte montrée à l'instant reste dans sa conversation, même si l'agenda l'avait déjà
{
  // deux cartes dans la même milliseconde : toujours la plus récente d'abord
  const two = new Actions(); const real = Date.now; Date.now = () => 1e12;
  try { for (const title of ['Piscine', 'Cinéma']) two.propose('c', { type: 'event', title, start: '2030-01-02T15:00:00.000Z' }); } finally { Date.now = real; }
  assert.deepStrictEqual(two._of('c').map((a) => a.title), ['Cinéma', 'Piscine']);
}
const store = new Actions();
let gone = false;
store.stale = () => gone;
const a = store.propose('c', { type: 'note', title: 'T' });
assert.strictEqual(store.all().length, 1);
gone = true;
assert.deepStrictEqual([store.all().length, store.list('c').length], [0, 0]);
gone = false;
assert.strictEqual(store.all()[0].id, a.id, 'cachée, jamais effacée');
gone = true;
store.propose('d', { type: 'note', title: 'U' });
assert.deepStrictEqual([store.all().length, store.list('d').length], [0, 1], 'montrée là où elle vient d\'être demandée');

// les cartes tirées des mails (lib/mail-actions.js) : même règle, cachées sans être effacées
const fs = require('fs'); const path = require('path'); const { MailActions } = require(repo + '/lib/mail-actions');
const box = new MailActions({ dir: fs.mkdtempSync(path.join(require('./env').args[1], 'stale-')), now: () => NOW });
box.propose({ type: 'event', title: 'Dentiste', start: at(28, 10), end: at(28, 11) });
let world = [];
box.stale = (c) => stale({ ...c, chatId: '', turn: 0 }, { now: NOW, events: world, tasks: [] });
assert.strictEqual(box.list().length, 1);
world = [ev()]; assert.strictEqual(box.list().length, 0);
world = []; assert.strictEqual(box.list().length, 1);
console.log(`cartes périmées OK (${n})`);
