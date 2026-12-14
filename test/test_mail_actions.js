// Cartes, dépenses et historique tirés des mails (lib/mail-actions.js)
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { MailActions, route } = require('../lib/mail-actions');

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

  console.log('mail-actions: OK');
})().catch((e) => { console.error(e); process.exit(1); });
