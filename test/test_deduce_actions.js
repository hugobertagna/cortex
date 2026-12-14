// Rendez-vous, tâches et dépenses tirés de la réponse de Claude (lib/deduce.js : parseActions)
'use strict';
const assert = require('assert');
const { parseActions, parseFacts, DEDUCE_SYSTEM } = require('../lib/deduce');

const ID = 'Mail/Gmail/2026-12-13 Votre voyage · 1';
const now = Date.parse('2026-12-14T12:00:00+01:00');
const answer = JSON.stringify([
  { fact: 'J\'habite à Caluire', fiche: 'Logement', section: 'Adresse', source: ID, confidence: 'sûr' },
  { type: 'event', title: 'Train Lyon → Saint-Vallier', start: '2026-12-20T17:04:00+01:00', end: '2026-12-20T18:02:00+01:00', place: 'Lyon Part-Dieu', source: ID, confidence: 'sûr' },
  { type: 'event', title: 'Dentiste', start: '2026-12-22', source: ID, confidence: 'probable' },
  { type: 'task', text: 'Payer la facture EDF', due: '2026-12-20', source: ID, confidence: 'sûr' },
  { type: 'expense', amount: '24,99', merchant: 'Sosh', date: '2026-12-05', category: 'Internet', source: ID },
  { type: 'event', title: 'Hors du lot', start: '2026-12-20T10:00', source: 'autre' },
  { type: 'event', title: '', start: '2026-12-20T10:00', source: ID },
  { type: 'event', title: 'Date illisible', start: 'jeudi prochain', source: ID },
  { type: 'event', title: 'Hier', start: '2026-12-13T10:00:00+01:00', end: '2026-12-13T11:00:00+01:00', source: ID, confidence: 'sûr' },
  { type: 'expense', amount: 'beaucoup', merchant: 'X', date: '2026-12-05', source: ID },
  { type: 'task', text: '   ', source: ID },
]);

const acts = parseActions(answer, [ID], now);
assert.deepStrictEqual(acts.map((a) => a.type + ':' + (a.title || a.text || a.merchant)),
  ['event:Train Lyon → Saint-Vallier', 'event:Dentiste', 'task:Payer la facture EDF', 'expense:Sosh']);
const [train, dentist, task, spend] = acts;
assert.strictEqual(train.allDay, false);
assert.strictEqual(train.start, new Date('2026-12-20T17:04:00+01:00').toISOString());
assert.strictEqual(train.end, new Date('2026-12-20T18:02:00+01:00').toISOString());
assert.strictEqual(train.place, 'Lyon Part-Dieu');
assert.strictEqual(train.confidence, 'sûr');
assert.deepStrictEqual([dentist.allDay, dentist.end, dentist.start, dentist.confidence], [true, null, '2026-12-22', 'probable']);
assert.deepStrictEqual([task.due, task.confidence, task.source], ['2026-12-20', 'sûr', ID]);
assert.deepStrictEqual([spend.amount, spend.date, spend.category], [24.99, '2026-12-05', 'Internet']);
// a fact keeps its place, the actions are not facts
assert.deepStrictEqual(parseFacts(answer, [ID]).map((f) => f.fact), ['J\'habite à Caluire']);
assert.strictEqual(parseActions('pas de JSON', [ID], now), null);
assert.match(DEDUCE_SYSTEM, /"type": "event"/);
console.log('deduce actions: OK');
