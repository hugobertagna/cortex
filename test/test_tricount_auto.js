// « L'ajouter tout seul chaque mois » (lib/tricount-auto.js), sur un faux Tricount et une fausse banque, à l'heure simulée :
// allumer, le mois suivant, le 31, chaque doute, réponse perdue, deux échecs, annuler, arrêter, deux Cortex.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const [repo, scratch] = require('./env').args;
const secrets = require(repo + '/lib/secrets');
const { MasterKey } = require(repo + '/lib/master-key');
const { Tricount } = require(repo + '/lib/tricount');
const { TricountCards } = require(repo + '/lib/tricount-cards');
const { TricountWrite, UNDO_MS } = require(repo + '/lib/tricount-write');
const { TricountAuto, RETRY_MS } = require(repo + '/lib/tricount-auto');
const { fake, URL_OK, entry, eur, member, MOI, BOB } = require('./fakes/tricount');

const code = async (p) => { try { await p; } catch (e) { return e; } throw new Error('aucune erreur'); };
const op = (day, amount = 11.99, label = 'PRLV SEPA MUZIKO') => ({ ref: `r-${label.at(-1)}-${amount}-${day}`, label, amount: -amount, bookedOn: day, paidOn: null });
const half = (total, a, b) => ({ amount: eur(`-${total}`), membership_owned: MOI, allocations: [[MOI, eur(`-${a}`)], [BOB, eur(`-${b}`)]] });
const line = (id, day, desc = 'Muziko', o = half('11.99', '6.00', '5.99')) => entry(id, { description: desc, date: `${day} 11:00:00.000000`, category: 'ENTERTAINMENT', ...o });

(async () => {
  const mk = new MasterKey({ dir: path.join(scratch, 'mk') });
  await mk.unlock('mot de passe des essais');
  secrets.useMasterKey(mk);
  const opened = [];

  // un Cortex, un tricount où Muziko est noté en novembre et décembre, et la banque qui a montré les deux
  async function world({ first = '2026-11-08', second = '2026-12-08', name = 'Muziko décembre' } = {}) {
    const net = await fake();
    opened.push(net.server);
    const { st } = net;
    st.registry.all_registry_entry = [line('a', first), line('b', second, name)];
    const w = { st, net, clock: Date.parse(second + 'T12:00:00') + 864e5, ops: [op(first), op(second)], shut: false };
    w.at = (day) => { w.clock = new Date(day + 'T15:00:00').getTime(); };
    w.lines = () => st.registry.all_registry_entry.map((x) => x.RegistryEntry);
    w.fresh = () => w.lines().slice(2).map((x) => [x.description, x.amount.value, x.date.slice(0, 10)]);
    w.posts = () => st.seen.filter((x) => x.method === 'POST' && /registry-entry$/.test(x.path)).length;
    w.cortex = async () => {
      const dir = fs.mkdtempSync(path.join(scratch, 'auto-'));
      const now = () => w.clock;
      const c = { dir, said: [], changes: 0 };
      c.tricount = new Tricount({ dir, base: net.base, now });
      const spending = { _remote: async () => ({ expenses: [] }) };
      const bankBox = {
        spentAs: () => null, link: async () => (w.shut ? { connected: true, shut: true } : { connected: true }), readable: async () => (w.shut ? [] : w.ops.map((o) => ({ ...o }))),
        paid: async (ref) => { const o = w.ops.find((x) => x.ref === ref); return { name: 'Muziko', amount: -o.amount, date: o.bookedOn, remoteId: null }; },
      };
      const l = await c.tricount.add(URL_OK);
      await c.tricount.choose(l.id, 'm-moi');
      c.list = l.id;
      c.start = () => {
        c.write = new TricountWrite({ dir, tricount: c.tricount, cards: new TricountCards({ dir, tricount: c.tricount, spending, now }), bankBox, spending, now });
        c.auto = new TricountAuto({ write: c.write, now, notify: (m) => c.said.push(m), onChange: () => c.changes++ });
      };
      c.start();
      c.on = async () => { const [h] = (await c.auto.view()).habits; const p = await c.auto.preview(h.key); await c.auto.enable(p.key, p); return p; };
      c.why = async () => (await c.write.due()).map((x) => [x.desc, x.amount, x.why]);
      return c;
    };
    w.c = await w.cortex();
    return w;
  }

  // ---------- éteint au départ ; allumer montre ce qui sera écrit ----------
  let w = await world();
  let { c } = w;
  w.at('2027-01-09');
  w.ops.push(op('2027-01-08'));
  assert.strictEqual(await c.auto.tick(), 0, 'éteint : rien');
  assert.deepStrictEqual(await c.why(), [['Muziko janvier', 11.99, undefined]], 'proposé comme avant');
  w.ops.pop();
  w.at('2026-12-24');
  const v = await c.auto.view();
  assert.deepStrictEqual([v.rules, v.added, v.habits.length], [[], [], 1]);
  const p = v.habits[0];
  assert.deepStrictEqual([p.title, p.desc, p.amount, p.shares, p.people, p.day], ['Week-end', 'Muziko janvier', 11.99, { 'm-moi': 600, 'm-bob': 599 }, [{ name: null, c: 600 }, { name: 'Bob <img src=x>', c: 599 }], 8]);
  for (const seen of [null, {}, { ...p, amount: 12 }, { ...p, desc: 'Autre' }, { ...p, shares: { 'm-moi': 1199 } }]) assert.strictEqual((await code(c.auto.enable(p.key, seen))).status, 409, 'jamais autre chose que ce qui était à l\'écran');
  assert.strictEqual((await code(c.auto.enable('inconnu', p))).status, 404);
  await c.auto.enable(p.key, p);
  assert.deepStrictEqual((await c.auto.view()).rules.map((r) => [r.key, r.note, r.changed]), [[p.key, null, false]]);
  assert.strictEqual(w.posts(), 0, 'allumer n\'écrit rien');
  assert.strictEqual(await c.auto.tick(), 0, 'les mois d\'avant ne sont jamais rattrapés');

  // ---------- le mois suivant : une fois ----------
  w.at('2027-01-09');
  w.ops.push(op('2027-01-08'), op('2027-01-07', 40, 'CARTE EPICERIE'));
  assert.deepStrictEqual(await c.why(), [], 'elle va s\'écrire : pas demandée');
  assert.deepStrictEqual(await Promise.all([c.auto.tick(), c.auto.tick()]), [1, 1], 'un seul passage à la fois');
  assert.deepStrictEqual(w.fresh(), [['Muziko janvier', '-11.99', '2027-01-08']]);
  assert.deepStrictEqual(w.lines()[2].allocations.map((a) => a.amount.value), ['-6.00', '-5.99']);
  assert.deepStrictEqual(c.said.map((m) => [m.title, m.body]), [['Ajouté au Tricount', '« Muziko janvier » dans « Week-end »']]);
  c.start(); // redémarré
  assert.strictEqual(await c.auto.tick(), 0);
  assert.strictEqual(w.posts(), 1);
  const [a] = (await c.auto.view()).added;
  assert.deepStrictEqual([a.desc, a.title, a.undo, a.key], ['Muziko janvier', 'Week-end', true, p.key]);
  // rien du relevé en clair, ni sur le disque ni dans l'état
  assert(!/MUZIKO/i.test(JSON.stringify(Object.values(c.write.state.autos).map(({ desc, stem, ...x }) => x))));
  assert(!/Muziko|MUZIKO|plain:/.test(fs.readFileSync(path.join(c.dir, 'tricount-writes.json'), 'utf8')));
  // le mois d'après, à partir de la ligne écrite seule
  w.at('2027-02-10');
  w.ops.push(op('2027-02-08'));
  assert.strictEqual(await c.auto.tick(), 1);
  assert.strictEqual(w.fresh()[1][0], 'Muziko février');
  // annulée : jamais réécrite, dite ; pas après un jour
  const feb = (await c.auto.view()).added[0];
  await c.write.undo(feb.uuid);
  assert.strictEqual(await c.auto.tick(), 0);
  assert.deepStrictEqual(await c.why(), [['Muziko février', 11.99, 'Tu as annulé cette ligne.']]);
  w.clock += UNDO_MS;
  assert.strictEqual((await c.auto.view()).added.find((x) => x.uuid === a.uuid), undefined, 'une semaine, pas plus');
  // arrêté
  await c.auto.disable(p.key);
  assert.strictEqual((await code(c.auto.disable(p.key))).status, 404);
  w.at('2027-03-09');
  w.ops.push(op('2027-03-08'));
  assert.strictEqual(await c.auto.tick(), 0);
  assert.strictEqual(w.fresh().length, 1);

  // ---------- le 31 du mois ; l'année qui change ----------
  w = await world({ first: '2026-11-30', second: '2026-12-31', name: 'Muziko Décembre 2026' });
  ({ c } = w);
  w.at('2027-01-02');
  await c.on();
  for (const [day, name] of [['2027-01-31', 'Muziko Janvier 2027'], ['2027-02-28', 'Muziko Février 2027'], ['2027-03-31', 'Muziko Mars 2027'], ['2027-04-30', 'Muziko Avril 2027']]) {
    w.at(day);
    w.ops.push(op(day));
    assert.strictEqual(await c.auto.tick(), 1, day);
    assert.deepStrictEqual(w.fresh().at(-1).slice(0, 1).concat(w.fresh().at(-1)[2]), [name, day]);
  }

  // ---------- chaque doute : rien n'est écrit, la raison est dite ----------
  const JAN = 'Muziko janvier';
  const doubt = async (text, change, { expect = [JAN, 11.99], day = '2027-01-09' } = {}) => {
    w = await world();
    ({ c } = w);
    w.at('2026-12-24');
    await c.on();
    w.at(day);
    w.ops.push(op('2027-01-08'));
    await change(w, c);
    assert.strictEqual(await c.auto.tick(), 0, text);
    const due = await c.why();
    assert.strictEqual(w.posts(), 0, 'rien n\'est parti : ' + text);
    if (!text) { assert.deepStrictEqual(due, []); return; }
    assert.strictEqual(due.length, 1, text + ' ' + JSON.stringify(due));
    assert.deepStrictEqual(due[0].slice(0, 2), expect);
    assert.match(due[0][2], text);
    // la fenêtre s'ouvre depuis cette proposition ; « Ignorer » vaut pour elle
    const [d] = await c.write.due();
    assert.strictEqual((await c.write.form('due:' + d.key)).draft.amount, expect[1]);
    await c.write.skip(d.key);
    assert.deepStrictEqual(await c.why(), []);
    assert.strictEqual(await c.auto.tick(), 0);
  };
  const reread = (x, y) => y.tricount.refresh(y.list, { click: true });
  await doubt(/prix a changé : 13,99\s€ au lieu de 11,99\s€/, (x) => { x.ops[2] = op('2027-01-08', 13.99); }, { expect: [JAN, 13.99] });
  await doubt(/nom sur ton relevé/, (x) => { x.ops[2] = op('2027-01-08', 11.99, 'PRLV SEPA MUZIKO PREMIUM'); });
  await doubt(/Deux prélèvements/, (x) => { x.ops.push(op('2027-01-05')); });
  await doubt(/plus de deux semaines/, () => {}, { day: '2027-01-28' });
  await doubt(/mois d'avant/, (x) => { x.ops.splice(1, 1); });
  await doubt(/membres/, async (x, y) => { x.st.registry.memberships.push(member('m-lea', 'Léa')); await reread(x, y); });
  await doubt(/partage/, async (x, y) => { x.lines()[1].allocations = line('b', '2026-12-08', '', half('11.99', '11.99', '0.00')).RegistryEntry.allocations; await reread(x, y); });
  await doubt(/autre montant/, async (x, y) => { Object.assign(x.lines()[1], line('b', '2026-12-08', 'Muziko décembre', half('12.99', '6.50', '6.49')).RegistryEntry); await reread(x, y); });
  await doubt(/ressemble/, async (x, y) => { x.st.registry.all_registry_entry.push(line('z', '2027-01-07', 'Musique', { ...half('11.99', '6.00', '5.99'), membership_owned: BOB })); await reread(x, y); });
  // changé dans Tricount sans que Cortex l'ait encore relu : vu juste avant d'écrire
  await doubt(/membres/, (x) => { x.st.registry.memberships.push(member('m-lea', 'Léa')); });
  await doubt(/ressemble/, (x) => { x.st.registry.all_registry_entry.push(line('z', '2027-01-07', 'Musique', { ...half('11.99', '6.00', '5.99'), membership_owned: BOB })); });
  // rien à dire : déjà notée à la main, un achat d'un autre jour chez le même marchand, un paiement en attente (jamais rendu)
  await doubt(null, (x) => { x.st.registry.all_registry_entry.push(line('z', '2027-01-08', 'Muziko janvier')); });
  await doubt(null, (x) => { x.ops[2] = op('2027-01-20', 9.99); }, { day: '2027-01-21' });
  await doubt(null, (x) => { x.ops.pop(); });
  await doubt(null, (x) => { x.shut = true; });
  assert.match((await c.auto.view()).rules[0].note, /banque est verrouillée/);
  await doubt(null, (x, y) => y.tricount.remove(y.list));
  assert.match((await c.auto.view()).rules[0].note, /plus branché/);

  // ---------- le nouveau prix, noté à la main : proposé de nouveau, puis il continue ----------
  w = await world();
  ({ c } = w);
  w.at('2026-12-24');
  const old = await c.on();
  w.at('2027-01-09');
  w.ops.push(op('2027-01-08', 13.99));
  const hand = async (n, day, desc) => c.write.add({ id: String(n).padStart(32, '0'), from: `bank:${op(day, 13.99).ref}`, list: c.list, desc, amount: 13.99, date: day, shares: { 'm-moi': 700, 'm-bob': 699 } });
  assert.strictEqual(await c.auto.offer((await hand(1, '2027-01-08', JAN)).uuid), null, 'un seul mois à ce prix ne fait pas une habitude');
  w.at('2027-02-09');
  w.ops.push(op('2027-02-08', 13.99));
  assert.strictEqual(await c.auto.tick(), 0);
  assert.deepStrictEqual(await c.auto.offer((await hand(2, '2027-02-08', 'Muziko février')).uuid), { key: old.key, changed: true });
  assert.strictEqual((await c.auto.view()).rules[0].changed, true);
  const next = await c.auto.preview(old.key);
  await c.auto.enable(old.key, next);
  w.at('2027-03-09');
  w.ops.push(op('2027-03-08', 13.99));
  assert.strictEqual(await c.auto.tick(), 1);
  assert.deepStrictEqual(w.fresh().at(-1), ['Muziko mars', '-13.99', '2027-03-08']);

  // ---------- pannes ----------
  const january = async () => { w = await world(); ({ c } = w); w.at('2026-12-24'); await c.on(); w.at('2027-01-09'); w.ops.push(op('2027-01-08')); };
  await january();
  w.st.lose = 'after'; // réponse perdue, la ligne y est : relue
  assert.strictEqual(await c.auto.tick(), 1);
  assert.deepStrictEqual([w.fresh().length, w.posts()], [1, 1]);
  await january();
  w.st.lose = 'before'; // jamais arrivée : un second essai plus tard, le même uuid
  assert.strictEqual(await c.auto.tick(), 0);
  assert.strictEqual(await c.auto.tick(), 0);
  assert.strictEqual(w.posts(), 1, 'pas tout de suite');
  assert.deepStrictEqual([c.said, await c.why()], [[], []], 'un échec ne se dit pas encore');
  w.clock += RETRY_MS;
  c.start();
  assert.strictEqual(await c.auto.tick(), 1);
  assert.strictEqual(w.fresh().length, 1);
  await january(); // deux échecs : dit une fois, plus d'essai
  for (let i = 0; i < 5; i++) { w.st.lose = 'before'; assert.strictEqual(await c.auto.tick(), 0); w.clock += RETRY_MS; }
  assert.strictEqual(w.posts(), 2);
  assert.deepStrictEqual(c.said.map((m) => m.title), ['À noter dans Tricount']);
  assert.match((await c.why())[0][2], /deux fois de suite/);
  w.st.lose = null;
  await january(); // Tricount refuse Cortex : tout s'arrête
  w.st.override = (req) => (/registry-entry$/.test(req.url) ? [422, {}] : null);
  await c.auto.tick();
  w.st.override = null;
  if (c.tricount.status().stopped) { const n = w.st.seen.length; w.clock += RETRY_MS; await c.auto.tick(); assert.strictEqual(w.st.seen.length, n, 'plus aucune demande'); }

  // ---------- deux Cortex du même compte ----------
  await january();
  const other = await w.cortex();
  w.at('2026-12-24');
  w.ops.pop();
  await other.on();
  w.at('2027-01-09');
  w.ops.push(op('2027-01-08'));
  await Promise.all([c.auto.tick(), other.auto.tick()]);
  w.clock += RETRY_MS;
  await c.auto.tick();
  await other.auto.tick();
  assert.strictEqual(w.fresh().length, 1, 'une seule ligne');
  assert.strictEqual(c.said.length + other.said.filter((m) => m.title === 'Ajouté au Tricount').length <= 2, true);
  // annulée sur l'un : l'autre ne la fait pas revenir
  const third = await w.cortex();
  third.write.state = null;
  const [mineOf] = [c, other].filter((x) => Object.values(x.write.state.made).some((m) => m.number));
  await mineOf.write.undo(Object.keys(mineOf.write.state.made)[0]);
  assert.strictEqual(w.fresh().length, 0);
  await third.write._load();
  third.write.state.autos = JSON.parse(JSON.stringify(mineOf.write.state.autos));
  await third.tricount.refresh(third.list, { click: true });
  assert.strictEqual(await third.auto.tick(), 0);
  w.clock += RETRY_MS;
  assert.strictEqual(await third.auto.tick(), 0);
  assert.strictEqual(w.fresh().length, 0);
  assert.deepStrictEqual((await third.why()).map((x) => x[2]), ['Cette ligne a été retirée de Tricount.']);
  // noté à la main sur l'un pendant que l'autre va l'écrire
  await january();
  const pc = await w.cortex();
  await pc.write.add({ id: '9'.repeat(32), from: 'bank:' + op('2027-01-08').ref, list: pc.list, desc: JAN, amount: 11.99, date: '2027-01-08', shares: { 'm-moi': 600, 'm-bob': 599 } });
  assert.strictEqual(await c.auto.tick(), 0);
  assert.strictEqual(w.fresh().length, 1);

  for (const s of opened) { s.close(); s.closeAllConnections(); }
  console.log('ajout automatique au Tricount OK');
})().catch((e) => { console.error(e); process.exit(1); });
