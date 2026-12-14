// Cartes, dépenses et historique tirés des mails (lib/mail-actions.js)
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { MailActions, route, acceptCard, undoDone } = require('../lib/mail-actions');

const now = Date.parse('2026-12-14T12:00:00+01:00');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mailact-'));
const train = { type: 'event', title: 'Train Lyon → Saint-Vallier', start: '2026-12-20T16:04:00.000Z', end: '2026-12-20T17:02:00.000Z', allDay: false, place: 'Lyon', source: 'm1', confidence: 'probable' };

(async () => {
  // the store
  const s = new MailActions({ dir, now: () => now });
  const c = s.propose(train, { mailId: 'm1', subject: 'Votre voyage', why: "Claude n'est pas sûr" });
  assert.ok(c && c.id && c.subject === 'Votre voyage');
  assert.strictEqual(s.propose(train, { mailId: 'm1', subject: 'Votre voyage', why: 'x' }), null, 'the same ticket twice');
  const yesterday = { ...train, title: 'Hier', start: '2026-12-13T09:00:00.000Z', end: '2026-12-13T10:00:00.000Z' };
  s.propose(yesterday, { mailId: 'm2', subject: 'Rappel', why: 'x' });
  const again = new MailActions({ dir, now: () => now });
  assert.deepStrictEqual(again.list().map((x) => x.title), ['Train Lyon → Saint-Vallier'], 'kept on disk, the past one gone');
  assert.strictEqual(again.take(c.id).title, train.title);
  assert.throws(() => again.take(c.id), /Carte introuvable/);
  const sp = { type: 'expense', amount: 24.99, merchant: 'Sosh', date: '2026-12-05', category: null, source: 'm3' };
  assert.ok(again.addExpense(sp, { mailId: 'm3' }));
  assert.strictEqual(again.addExpense(sp, { mailId: 'm3' }), null);
  assert.deepStrictEqual(again.expenses().map((e) => e.amount), [24.99]);
  for (let i = 0; i < 205; i++) again.record({ kind: 'task', label: 't' + i, undo: null });
  assert.strictEqual(again.history().length, 200);
  assert.strictEqual(again.history()[0].label, 't204', 'newest first');

  // route: what Claude found goes to its place
  const icloud = { account: 'ic', calendar: '', id: '', label: 'iCloud', of: 'iCloud' };
  const mk = () => {
    const calls = { write: [], tasks: [] };
    const store = new MailActions({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'route-')), now: () => now });
    const deps = (more = {}) => ({ store, calendar: icloud, events: [], now, subjectOf: () => 'Votre voyage',
      write: async (cal, ev) => { calls.write.push([cal.account, ev.title]); return { uid: 'u1' }; },
      addTask: async (t) => { calls.tasks.push(t.text); return { id: 'T1' }; }, ...more });
    return { calls, store, deps };
  };
  const sureTrain = { ...train, confidence: 'sûr', sure: true };
  let k = mk();
  let r = await route([sureTrain], k.deps());
  assert.deepStrictEqual(k.calls.write, [['ic', 'Train Lyon → Saint-Vallier']], 'sure: written in the favorite');
  assert.strictEqual(r.added.length, 1);
  assert.deepStrictEqual(k.store.history()[0].undo, { kind: 'event', account: 'ic', uid: 'u1' });
  r = await route([sureTrain], k.deps());
  assert.strictEqual(k.calls.write.length, 1, 'the same mail read again: nothing twice');
  // already in the agenda (Gmail adds the tickets itself)
  k = mk();
  await route([sureTrain], k.deps({ events: [{ start: '2026-12-20T16:00:00.000Z', end: '2026-12-20T17:05:00.000Z', summary: 'TER Lyon Saint-Vallier' }] }));
  assert.deepStrictEqual(k.calls.write, []);
  assert.match(k.store.history()[0].label, /déjà dans ton agenda/);
  assert.strictEqual(k.store.list().length, 0);
  // not sure, all day, no calendar: a card each, nothing written
  k = mk();
  r = await route([{ ...train, sure: false }, { ...sureTrain, title: 'Dentiste', start: '2026-12-22', end: null, allDay: true, source: 'm2' }], k.deps());
  assert.deepStrictEqual(k.calls.write, []);
  assert.deepStrictEqual(k.store.list().map((c) => c.why), ["Claude n'est pas sûr", "pas d'heure"]);
  k = mk();
  await route([sureTrain], k.deps({ calendar: null }));
  assert.deepStrictEqual(k.store.list().map((c) => c.why), ['aucun agenda choisi']);
  // a sure task is added, a probable one proposed; an expense is kept on the PC
  k = mk();
  r = await route([{ type: 'task', text: 'Payer EDF', due: '2026-12-20', source: 'm4', sure: true }, { type: 'task', text: 'Rappeler', due: null, source: 'm5', sure: false },
    { type: 'expense', amount: 9.99, merchant: 'Netflix', date: '2026-12-01', category: null, source: 'm6' }], k.deps());
  assert.deepStrictEqual(k.calls.tasks, ['Payer EDF']);
  assert.deepStrictEqual(k.store.list().map((c) => c.text), ['Rappeler']);
  assert.deepStrictEqual(k.store.expenses().map((e) => e.merchant), ['Netflix']);
  // a write that fails (agenda unreachable): a card, never lost
  k = mk();
  await route([sureTrain], k.deps({ write: async () => { throw new Error('réseau'); } }));
  assert.deepStrictEqual(k.store.list().map((c) => c.why), ["l'agenda n'a pas répondu : réseau"]);

  // review: two mails of one burst for the same appointment, titled differently by Claude: written once
  k = mk();
  const rdv = (title, source) => ({ type: 'event', title, start: '2026-12-18T09:00:00.000Z', end: '2026-12-18T10:00:00.000Z', allDay: false, place: '', source, confidence: 'sûr', sure: true });
  await route([rdv('RDV dentiste', 'd1'), rdv('Rappel : dentiste', 'd2')], k.deps());
  assert.strictEqual(k.calls.write.length, 1, 'the burst: one event');
  // review: the agenda is read again before writing (Gmail may just have added the ticket itself)
  k = mk();
  let asked = 0;
  await route([sureTrain], k.deps({ events: [], freshEvents: async () => { asked++; return [{ start: '2026-12-20T16:00:00.000Z', end: '2026-12-20T17:05:00.000Z', summary: 'Train Lyon' }]; } }));
  assert.deepStrictEqual([asked, k.calls.write.length], [1, 0], 'fresh agenda read once, nothing written twice');
  k = mk();
  asked = 0;
  await route([{ type: 'expense', amount: 1, merchant: 'X', date: '2026-12-01', source: 'e1' }], k.deps({ freshEvents: async () => { asked++; return []; } }));
  assert.strictEqual(asked, 0, 'no appointment: the agenda is not read');

  // an all-day appointment the agenda has already (a hotel stay): no useless card
  k = mk();
  await route([{ ...sureTrain, title: 'Hôtel Orcières', start: '2026-12-26', end: null, allDay: true, source: 'h1' }],
    k.deps({ events: [{ start: '2026-12-25T23:00:00.000Z', end: '2026-12-27T23:00:00.000Z', allDay: true, summary: 'Séjour Orcières' }] }));
  assert.deepStrictEqual([k.store.list().length, k.calls.write.length], [0, 0]);
  assert.match(k.store.history()[0].label, /déjà dans ton agenda/);
  // Outlook gives the event's id (ref), not a uid: still undoable
  k = mk();
  await route([sureTrain], k.deps({ write: async () => ({ ref: 'R1' }) }));
  const ol = k.store.history()[0];
  assert.deepStrictEqual(ol.undo, { kind: 'event', account: 'ic', uid: null, ref: 'R1' });
  const del = [];
  const u = await undoDone(ol.id, { store: k.store, eventDelete: async (...x) => del.push(x), removeTask: async () => {} });
  assert.deepStrictEqual(del, [['ic', null, 'R1']]);
  assert.match(u.label, /Train Lyon/, 'the label, for the log');

  // a card accepted by a click, and what was added undone
  k = mk();
  await route([{ ...train, sure: false }, { type: 'task', text: 'Rappeler', due: null, source: 'm5', sure: false }], k.deps());
  const [evCard, taskCard] = k.store.list();
  await assert.rejects(acceptCard(evCard.id, { ...k.deps({ calendar: null }) }), /Choisis un agenda que Cortex peut modifier/);
  assert.strictEqual(k.store.list().length, 2, 'refused: the card stays');
  const done = await acceptCard(evCard.id, { ...k.deps(), changes: { title: 'Train pour Saint-Vallier' } });
  assert.deepStrictEqual(k.calls.write.at(-1), ['ic', 'Train pour Saint-Vallier']);
  assert.deepStrictEqual(done.undo, { kind: 'event', account: 'ic', uid: 'u1' });
  await acceptCard(taskCard.id, k.deps());
  assert.deepStrictEqual(k.calls.tasks, ['Rappeler']);
  assert.strictEqual(k.store.list().length, 0);
  // all day: put at 9 h, one hour, unless the user gave a time
  k = mk();
  await route([{ ...train, title: 'Dentiste', start: '2026-12-22', end: null, allDay: true, source: 'm9', sure: true }], k.deps());
  let written;
  await acceptCard(k.store.list()[0].id, k.deps({ write: async (cal, ev) => { written = ev; return { uid: 'u2' }; } }));
  assert.strictEqual(new Date(written.start).getHours(), 9);
  assert.strictEqual(Date.parse(written.end) - Date.parse(written.start), 3600e3);
  const undone = [];
  await undoDone(k.store.history()[0].id, { store: k.store, eventDelete: async (account, uid) => undone.push([account, uid]), removeTask: async () => {} });
  assert.deepStrictEqual(undone, [['ic', 'u2']]);
  assert.strictEqual(k.store.history().length, 0);
  await assert.rejects(undoDone('nope', { store: k.store }), /Déjà annulé/);

  console.log('mail-actions: OK');
})().catch((e) => { console.error(e); process.exit(1); });
