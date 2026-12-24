// Le compteur de ce qui attend un oui (GET /api/pending, lib/pending.js) : des nombres, lus sans rien changer ; un Mes
// Dépenses muet donne null, jamais 0 ni une attente sans fin.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const base = fs.mkdtempSync(path.join(scratch, 'pending-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
process.env.CORTEX_TRICOUNT_API = 'http://127.0.0.1:9'; // jamais le vrai
const { pending } = require(repo + '/lib/pending');
const { Actions } = require(repo + '/lib/actions');

(async () => {
  const actions = new Actions();
  const add = (chat, a) => actions.propose(chat, a);
  add('c1', { type: 'mail', to: 'a@b.fr' }); add('c2', { type: 'mail_tidy' });
  add('c1', { type: 'mail', to: 'seul@b.fr', autoAt: Date.now() + 5000 }); // part seul : n'attend pas un oui
  add('c1', { type: 'event' }); add('c1', { type: 'event_update' }); add('c1', { type: 'event_delete' });
  add('c1', { type: 'note' }); add('weekly', { type: 'note' }); // le bilan ouvert à l'écran
  add('c1', { type: 'web_booking' }); add('c1', { type: 'site_login' });
  const what = (o = {}) => ({
    actions, mailActions: { list: () => [{ type: 'event' }, { type: 'task' }] }, profile: { waiting: () => [1, 2] },
    spending: { list: async () => ({ account: { connected: true }, cards: [1, 2], likely: [3] }) },
    tricountCards: { list: async () => ({ account: { connected: true }, cards: [1], likely: [], apart: [2], changes: [3] }) },
    bankBox: { list: async () => ({ connected: true, account: { connected: true }, cards: [1, 2], likely: [3], income: [4] }) }, ...o,
  });
  const r = await pending(what());
  assert.deepStrictEqual(r, { total: 20, spending: 3, tricount: 3, bank: 4, mail: 2, agenda: 4, note: 1, task: 1, profile: 2 });
  assert.strictEqual(r.total, r.spending + r.tricount + r.bank + r.mail + r.agenda + r.note + r.task + r.profile);

  // Mes Dépenses en panne, ou muet
  const down = await pending(what({ spending: { list: async () => ({ account: { connected: true }, error: 'panne', cards: [], likely: [] }) }, tricountCards: { list: () => new Promise(() => {}) } }), { waitMs: 50 });
  assert.deepStrictEqual([down.spending, down.tricount, down.total], [null, null, 14]);
  const broken = await pending(what({ spending: { list: async () => { throw new Error('x'); } } }));
  assert.strictEqual(broken.spending, null);

  // les cartes elles-mêmes, toutes conversations
  const c = await pending(what(), { cards: true });
  assert.deepStrictEqual(c.actions.map((a) => a.type).sort(), ['event', 'event_delete', 'event_update', 'mail', 'mail_tidy', 'note']);
  assert.ok(c.actions.every((a) => a.id && a.chatId));

  // par la route, sur un Cortex vide
  fs.mkdirSync(path.join(base, 'v'));
  const srv = await require(repo + '/server').startServer({ vaultDir: path.join(base, 'v'), port: 0, log: () => {} });
  try {
    const get = async (p, headers = {}) => { const x = await fetch(srv.url + p, { headers }); return { status: x.status, ...(await x.json()) }; };
    assert.deepStrictEqual(await get('/api/pending'), { status: 200, total: 0, spending: 0, tricount: 0, bank: 0, lots: 0, mail: 0, agenda: 0, note: 0, task: 0, profile: 0 });
    srv.actions.propose('c1', { type: 'note', title: 'T' });
    assert.strictEqual((await get('/api/pending')).total, 1);
    assert.strictEqual((await get('/api/pending?cards=1')).actions[0].title, 'T');
    assert.strictEqual((await get('/api/pending', { 'X-Cortex-Chat': 'c1' })).status, 403);
  } finally { srv.close(); srv.server.closeAllConnections?.(); }
  console.log('pending OK');

})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => setTimeout(() => process.exit(), 1500).unref());
