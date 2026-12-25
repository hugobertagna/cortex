// Une lecture de Mes Dépenses commencée avant une autre, ou avant un ajout, et qui finit après : elle ne remplace pas la bonne
// (lib/spending.js, `cache`). Sinon l'écran Argent montrait l'état d'avant pendant deux minutes.
'use strict';
const assert = require('assert');
const [repo] = require('./env').args;
const { Spending } = require(repo + '/lib/spending');
const { Groups } = require(repo + '/lib/groups');

const spend = (id) => ({ id, desc: 'Achat ' + id, amount: 5, category: 'Courses', date: '2026-12-01' });
(async () => {
  const app = { expenses: [spend('A')], held: null };
  // les dépenses sont lues tout de suite ; les événements, donc la fin de la lecture, attendent `held`
  const client = { call: (m, p) => (p === '/api/expenses' ? Promise.resolve([...app.expenses]) : p === '/api/categories' ? Promise.resolve([{ name: 'Courses' }]) : Promise.resolve(app.held).then(() => [])) };
  const s = new Spending(null, { client });
  const ids = async () => (await s._remote()).expenses.map((e) => e.id).join();
  const slow = (fresh = true) => { let end; app.held = new Promise((r) => { end = r; }); const read = s._remote(fresh); app.held = null; return async () => { end(); return (await read).expenses.map((e) => e.id).join(); }; };

  // une autre lecture, commencée après, a fini avant
  let end = slow();
  app.expenses = [spend('A'), spend('B')];
  await s._remote(true);
  assert.strictEqual(await end(), 'A');
  assert.strictEqual(await ids(), 'A,B', 'la dernière commencée reste');

  // un ajout pendant la lecture : elle ne compte plus, tout est relu
  s.cache = null;
  end = slow();
  app.expenses.push(spend('C'));
  s.cache = null;
  await end();
  assert.strictEqual(s.cache, null);
  assert.strictEqual(await ids(), 'A,B,C');

  // sans rien entre-temps, gardée : pas une demande de plus
  const { cache } = s;
  assert.strictEqual(await s._remote(), cache);

  // les groupes ne gardent pas non plus ce qu'ils ont calculé d'une vieille lecture
  const g = Object.assign(Object.create(Groups.prototype), { spending: s, now: Date.now, soon: null, _world: async () => { const r = await s._remote(true); return { read: r, ids: r.expenses.map((e) => e.id).join() }; } });
  let go;
  app.held = new Promise((r) => { go = r; });
  const old = g._soon({ groups: [] });
  app.held = null;
  app.expenses.push(spend('D'));
  await s._remote(true);
  go();
  assert.strictEqual((await old).w.ids, 'A,B,C');
  assert.strictEqual((await g._soon({ groups: [] })).w.ids, 'A,B,C,D');
  console.log('lecture de Mes Dépenses en retard : OK');
})().catch((e) => { console.error(e); process.exit(1); });
