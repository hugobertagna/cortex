// lib/bank.js : le client de la socket du service cortex-banque (scripts/vm/banque/), contre un faux service qui parle
// le même protocole (test/fakes/banque.js). Données inventées.
'use strict';
const assert = require('assert');
const net = require('net');
const path = require('path');
const [repo, scratch] = require('./env').args;
const { Bank } = require(path.join(repo, 'lib', 'bank'));
const { startFakeBank, OPERATIONS, pipe } = require('./fakes/banque');

const refuses = (p, code) => assert.rejects(p, (e) => { assert.strictEqual(e.code, code, e.message); return true; });

(async () => {
  // pas installé : l'écran reste caché, rien ne lève
  const none = new Bank({ socket: pipe(scratch, 'absent') });
  assert.deepStrictEqual(await none.status(), { installed: false, state: 'absent' });
  await refuses(none.operations(), 'absent');
  const off = new Bank({ socket: null });
  assert.deepStrictEqual(await off.status(), { installed: false, state: 'absent' }, 'un PC : aucune socket');

  // reliée : les opérations, et rien d'autre que les cinq champs
  const fake = await startFakeBank({ dir: scratch });
  const bank = new Bank({ socket: fake.socket });
  const st = await bank.status();
  assert.strictEqual(st.installed, true);
  assert.strictEqual(st.state, 'ok');
  const ops = await bank.operations();
  assert.deepStrictEqual(ops, OPERATIONS);
  for (const o of ops) assert.deepStrictEqual(Object.keys(o), ['ref', 'label', 'amount', 'bookedOn', 'paidOn']);

  // en cours : à part, trois champs, sans référence ; un service d'avant n'en parle pas
  assert.deepStrictEqual(await bank.waiting(), []);
  fake.set({ waiting: [{ label: 'ACHAT CB EN COURS', amount: -4.2, on: null, ref: 'X', iban: 'x' }, { label: 'ACHAT CB LIBRAIRIE EXEMPLE', amount: -7, on: '2026-01-21' }] });
  assert.deepStrictEqual(await bank.waiting(), [{ label: 'ACHAT CB EN COURS', amount: -4.2, on: null }, { label: 'ACHAT CB LIBRAIRIE EXEMPLE', amount: -7, on: '2026-01-21' }]);
  assert.deepStrictEqual(await bank.operations(), OPERATIONS);
  for (const waiting of [{}, 'x', [null], [{ label: 'x', amount: '4', on: null }], [{ label: 'x', amount: 4, on: 'hier' }]]) { fake.set({ waiting }); await refuses(bank.waiting(), 'format'); }
  fake.set({ waiting: undefined });

  // verrouillée : une erreur qui le dit, jamais une liste vide (« rien de neuf » serait faux)
  fake.set({ state: 'locked' });
  await refuses(bank.operations(), 'locked');

  // une réponse qui n'est pas celle attendue : refusée, jamais « aucune opération »
  fake.set({ state: 'ok', operations: { surprise: true } });
  await refuses(bank.operations(), 'format');
  fake.set({ operations: [{ ref: 'x', label: 'y', amount: '12', bookedOn: '2026-01-02', paidOn: null }] });
  await refuses(bank.operations(), 'format');
  await fake.close();

  // un service qui répond n'importe quoi, trop, ou rien
  const rogue = (name, answer) => new Promise((ok) => { const s = net.createServer((c) => { c.on('error', () => {}); answer(c); }); s.listen(pipe(scratch, name), () => ok(s)); });
  let s = await rogue('bavard', (c) => { const t = setInterval(() => { if (!c.destroyed) c.write('x'.repeat(1 << 20)); }, 1); c.on('close', () => clearInterval(t)); });
  await refuses(new Bank({ socket: pipe(scratch, 'bavard') }).operations(), 'format');
  s.close();
  s = await rogue('muet', () => {});
  await refuses(new Bank({ socket: pipe(scratch, 'muet'), timeout: 200 }).operations(), 'silent');
  const mute = await new Bank({ socket: pipe(scratch, 'muet'), timeout: 200 }).status();
  assert.strictEqual(mute.installed, true);
  assert.strictEqual(mute.state, 'down');
  s.close();
  console.log('bank (client de la socket) OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
