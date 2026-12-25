// « Ajouter au Tricount » (lib/tricount-write.js, addEntry et removeEntry de lib/tricount.js) sur un faux Tricount : une ligne
// et une seule, réponse perdue, ligne qui ressemble, « Annuler » de cette ligne seulement, refus, et « À noter » (dueOf).
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const [repo, scratch] = require('./env').args;
const secrets = require(repo + '/lib/secrets');
const { MasterKey } = require(repo + '/lib/master-key');
const { Tricount } = require(repo + '/lib/tricount');
const { TricountCards } = require(repo + '/lib/tricount-cards');
const { TricountWrite, dueOf, UNDO_MS } = require(repo + '/lib/tricount-write');
const { split, lastOf, ratio, readPart, readCents } = require(repo + '/public/tricount-add.js');
const { fake, URL_OK, LINK, entry, eur, MOI, BOB } = require('./fakes/tricount');

const hex = (n) => String(n).padStart(32, '0');
const code = async (p) => { try { await p; } catch (e) { return e; } throw new Error('aucune erreur'); };

(async () => {
  // ---------- le partage au centime ----------
  assert.deepStrictEqual(split(1001, { a: 1, b: 1 }, ['a', 'b']), { a: 501, b: 500 }, 'le centime de trop pour le premier');
  assert.deepStrictEqual(split(100, { a: 1, b: 1, c: 1 }, ['a', 'b', 'c']), { a: 34, b: 33, c: 33 });
  assert.deepStrictEqual(split(3000, { a: 2000, b: 1000 }, ['b', 'a']), { b: 1000, a: 2000 });
  assert.deepStrictEqual(split(500, { b: 1 }, ['a', 'b']), { b: 500 });
  for (let t = 1; t < 400; t += 7) assert.strictEqual(Object.values(split(t, { a: 3, b: 7, c: 11 }, ['a', 'b', 'c'])).reduce((x, y) => x + y, 0), t);
  assert.strictEqual(lastOf([{ desc: 'Loyer  Été' }], 'loyer ete').desc, 'Loyer  Été');
  assert.strictEqual(lastOf([{ desc: 'Loyer' }], ''), null);
  {
    // le même abonnement, un autre mois : la plus récente ; sans mois dedans, le nom exact d'abord
    const of = (desc, ...past) => lastOf(past.map((d) => ({ desc: d })), desc)?.desc;
    assert.strictEqual(of('Musique décembre', 'Pizza', 'Musique novembre', 'Musique octobre'), 'Musique novembre');
    assert.strictEqual(of('Musique Janvier 2027', 'musique décembre 2026'), 'musique décembre 2026');
    assert.strictEqual(of('Musique décembre', 'Musique novembre', 'Musique décembre'), 'Musique novembre', 'pas celle d\'il y a un an');
    assert.strictEqual(of('Musique', 'Musique novembre'), 'Musique novembre');
    assert.strictEqual(of('Musique', 'Musique novembre', 'Musique'), 'Musique');
    assert.strictEqual(of('Musique décembre', 'Musique famille novembre', 'Novembre', 'Pizza décembre'), undefined, 'un autre nom');
    assert.strictEqual(of('décembre', 'novembre', 'Musique novembre'), undefined, 'un nom qui n\'est qu\'un mois');
  }
  assert.deepStrictEqual(ratio({ a: 600, b: 300 }), { a: 2, b: 1 });
  assert.deepStrictEqual(ratio({ a: 667, b: 333 }), { a: 2, b: 1 }, 'au centime près');
  assert.deepStrictEqual(ratio({ a: 500, b: 0 }), { a: 1 });
  assert.strictEqual(ratio({ a: 24000, b: 20000, c: 20000 }), null, 'pas de parts simples : en montants');
  assert.deepStrictEqual(['', '1', '0,5', '½', '1½', '1/2', ' 2 ', 'x', '1/0', '-1', '1e3'].map(readPart), [0, 1, 0.5, 0.5, 1.5, 0.5, 2, null, null, null, null]);
  assert.deepStrictEqual(['', '6', '6,5', '6.05 €', '0', '6,505', 'x', '-1'].map(readCents), [0, 600, 650, 605, 0, null, null, null]);

  const mk = new MasterKey({ dir: path.join(scratch, 'mk') });
  await mk.unlock('mot de passe des essais');
  secrets.useMasterKey(mk);
  const { st, server, base } = await fake();
  const dir = fs.mkdtempSync(path.join(scratch, 'tri-write-'));
  let clock = new Date(2026, 11, 23, 15).getTime();
  const now = () => clock;
  const tricount = new Tricount({ dir, base, now });
  const spending = { expenses: [{ id: 'E1', desc: 'Pizza', amount: 21.24, date: '2026-11-23', category: 'Loisirs' }, { id: 'E2', desc: 'Salaire', amount: 9, date: '2026-12-01', category: 'Revenus' }, { id: 'E3', desc: 'Essence', amount: 40, date: '2026-10-02', category: 'Transport' }] };
  spending._remote = async () => ({ expenses: spending.expenses });
  const cards = new TricountCards({ dir, tricount, spending, now });
  const bank = { ops: [], spentAs: () => bank.spent || null, readable: async () => bank.ops, paid: async (ref) => { const o = bank.ops.find((x) => x.ref === ref); return { name: 'Du relevé', amount: -o.amount, date: o.paidOn, remoteId: null }; } };
  const make = () => new TricountWrite({ dir, tricount, cards, bankBox: bank, spending, now });
  let w = make();
  const lines = () => st.registry.all_registry_entry.map((x) => x.RegistryEntry);
  const origin = JSON.stringify(lines());
  const people = JSON.stringify(st.registry.memberships);
  const intact = () => { assert.strictEqual(JSON.stringify(lines().slice(0, 6)), origin, 'les lignes des autres ne bougent pas'); assert.strictEqual(JSON.stringify(st.registry.memberships), people); };
  const writes = () => st.seen.filter((x) => x.method === 'DELETE' || /registry-(?:entry|synchronization)/.test(x.path)).length;

  const l = await tricount.add(URL_OK);
  assert.strictEqual(w.on(), false, 'pas avant « Qui es-tu ? »');
  await tricount.choose(l.id, 'm-moi');
  assert.strictEqual(w.on(), true);
  assert.strictEqual(writes(), 0, 'lire n\'écrit ni ne synchronise');

  // ---------- la fenêtre : préremplie, sans rien écrire ----------
  const f = await w.form('spend:E1');
  assert.deepStrictEqual(f.draft, { list: l.id, desc: 'Pizza', amount: 21.24, date: '2026-11-23' });
  assert.deepStrictEqual(f.lists[0].names.find((x) => x.desc === 'Pizza').shares, { 'm-bob': 1000, 'm-moi': 1000 });
  assert.deepStrictEqual(f.done, []);
  assert.strictEqual((await code(w.form('spend:E2'))).status, 400, 'une rentrée d\'argent');
  // un autre mois : le tricount est reconnu, le nom reste celui de la dépense
  spending.expenses.push({ id: 'E4', desc: 'Pizza décembre', amount: 21.24, date: '2026-12-23', category: 'Loisirs' });
  const f4 = await w.form('spend:E4');
  assert.deepStrictEqual([f4.draft.list, f4.draft.desc], [l.id, 'Pizza décembre']);
  assert.strictEqual((await code(w.form(''))).status, 400);
  assert.strictEqual((await code(w.form('spend:rien'))).status, 404);
  assert.strictEqual(writes(), 0);

  // ---------- ajouter : synchronisé une fois, relu juste ----------
  const body = { id: hex(1), from: 'spend:E1', list: l.id, desc: 'Pizza', amount: '21,25', date: '2026-11-23', weights: { 'm-moi': 1, 'm-bob': 1 } };
  for (const [bad, status] of [[{ id: 'x' }, 400], [{ desc: ' ' }, 400], [{ amount: '0' }, 400], [{ amount: 'abc' }, 400], [{ date: '2026-02-30' }, 400], [{ weights: {} }, 400], [{ weights: { inconnu: 1 } }, 409], [{ weights: { 'm-moi': -1 } }, 400], [{ list: 'autre' }, 400], [{ from: '' }, 400]]) assert.strictEqual((await code(w.add({ ...body, ...bad }))).status, status, JSON.stringify(bad));
  assert.strictEqual(writes(), 0, 'une saisie refusée n\'appelle pas Tricount');
  const a = await w.add(body);
  assert.deepStrictEqual([a.ok, a.already, a.undo, a.date, a.amount], [true, undefined, true, '2026-11-23', 21.25]);
  assert.deepStrictEqual(a.shares, { 'm-moi': 1063, 'm-bob': 1062 }, 'le centime de trop pour lui');
  assert.strictEqual(lines().length, 7);
  assert.strictEqual(lines()[6].membership_owned, MOI);
  intact();
  assert.strictEqual(st.seen.filter((x) => /synchronization/.test(x.path)).length, 1);
  // pas une carte « Tricount » à ajouter dans Mes Dépenses, ni un changement à signaler
  assert.deepStrictEqual({ ...cards.marks[`${l.id}:${a.uuid}`], at: 0, snap: 0 }, { status: 'same', at: 0, remoteId: 'E1', desc: 'Pizza', snap: 0, written: true });
  const done = (await w.form('spend:E1')).done;
  assert.deepStrictEqual(done.map((x) => [x.uuid, x.undo]), [[a.uuid, true]]);

  // le même clic deux fois, le même id après un redémarrage : une seule ligne
  assert.strictEqual((await w.add(body)).already, true);
  w = make();
  assert.strictEqual((await w.add(body)).already, true);
  assert.strictEqual(lines().length, 7);

  // ---------- une ligne qui ressemble ----------
  const e2 = await code(w.add({ ...body, id: hex(2), desc: 'Autre nom' }));
  assert.deepStrictEqual([e2.status, e2.maybe.map((x) => x.uuid)], [409, [a.uuid]]);
  const e3 = await code(w.add({ ...body, id: hex(2), date: '2026-12-22', desc: 'Resto', amount: 30 }));
  assert.deepStrictEqual(e3.maybe.map((x) => [x.desc, x.payer]), [['Courses', 'Bob <img src=x>']], 'payée par un autre, même montant');
  assert.strictEqual(lines().length, 7);
  const forced = await w.add({ ...body, id: hex(2), date: '2026-12-22', desc: 'Resto', amount: 30, anyway: e3.maybe.map((x) => x.uuid) });
  assert.strictEqual(lines().length, 8);

  // ---------- « Annuler » : cette ligne, et elle seule ----------
  assert.strictEqual((await code(w.undo('e-pizza'))).status, 404, 'jamais la ligne de quelqu\'un d\'autre');
  assert.deepStrictEqual(await w.undo(forced.uuid), { ok: true });
  assert.strictEqual(lines().length, 7);
  assert.strictEqual(cards.marks[`${l.id}:${forced.uuid}`], undefined);
  assert.strictEqual((await code(w.undo(forced.uuid))).status, 404);
  assert.strictEqual((await code(w.add({ ...body, id: hex(2) }))).status, 409, 'une saisie annulée ne repart pas : son uuid ne reviendrait pas');
  intact();
  // changée depuis par quelqu'un : Cortex n'y touche plus
  lines()[6].description = 'Pizza et vin';
  assert.strictEqual((await code(w.undo(a.uuid))).status, 409);
  assert.strictEqual(lines().length, 7);
  lines()[6].description = 'Pizza';
  // réponse perdue pendant l'annulation : relue
  st.lose = 'after';
  assert.deepStrictEqual(await w.undo(a.uuid), { ok: true });
  assert.strictEqual(lines().length, 6);
  // déjà retirée par un autre ; trop tard
  const b1 = await w.add({ ...body, id: hex(3) });
  st.registry.all_registry_entry.pop();
  assert.deepStrictEqual(await w.undo(b1.uuid), { ok: true, gone: true });
  const b2 = await w.add({ ...body, id: hex(4) });
  clock += UNDO_MS;
  assert.strictEqual((await code(w.undo(b2.uuid))).status, 409);
  clock -= UNDO_MS;
  await w.undo(b2.uuid);
  assert.strictEqual(lines().length, 6);

  // ---------- réponse perdue ----------
  st.lose = 'after'; // arrivée quand même : relue, sans nouvel essai
  const n = writes();
  const c = await w.add({ ...body, id: hex(5), from: 'spend:E3', desc: 'Essence', amount: 40, date: '2026-10-02' });
  assert.strictEqual(writes(), n + 1);
  assert.strictEqual(c.undo, false, 'sans le numéro de la ligne, Cortex ne la retire pas');
  assert.strictEqual((await code(w.undo(c.uuid))).status, 409);
  assert.strictEqual(lines().length, 7);
  st.registry.all_registry_entry.pop();
  st.lose = 'before'; // jamais arrivée
  const d = { ...body, id: hex(6), from: 'spend:E1' };
  const lost = await code(w.add(d));
  assert.deepStrictEqual([lost.unsure, lost.code], [true, 'unsure']);
  assert.strictEqual(lines().length, 6);
  // la fenêtre rouverte (un autre id), même après un redémarrage : le même uuid repart
  w = make();
  const sent = Object.entries((await w._load()).made).find(([, m]) => m.status === 'sending')[0];
  const again = await w.add({ ...d, id: hex(7) });
  assert.deepStrictEqual([again.uuid, lines().length], [sent, 7]);
  await w.undo(again.uuid);
  // arrivée, mais Tricount tombe avant la relecture : l'essai suivant la trouve
  let down = false;
  st.override = (req) => { if (req.method === 'POST' && /registry-entry$/.test(req.url)) down = true; return down && req.method === 'GET' ? [503, {}] : null; };
  assert.strictEqual((await code(w.add({ ...d, id: hex(8) }))).unsure, true);
  st.override = null;
  assert.strictEqual(lines().length, 7);
  const found = await w.add({ ...d, id: hex(9), desc: 'Pizza du soir' });
  assert.deepStrictEqual([found.already, found.differs, found.desc, lines().length], [true, true, 'Pizza', 7]);
  assert.strictEqual(found.undo, true, 'le numéro reçu avant la panne sert encore');
  await w.undo(found.uuid);
  // un essai perdu, sa ligne retirée par un autre : l'uuid est mort, le suivant est neuf
  st.lose = 'before';
  await code(w.add({ ...d, id: hex(10) }));
  st.dead.add(Object.entries(w.state.made).find(([, m]) => m.status === 'sending')[0]);
  assert.strictEqual((await code(w.add({ ...d, id: hex(11) }))).code, 'absent');
  await w.undo((await w.add({ ...d, id: hex(12) })).uuid);
  assert.strictEqual(lines().length, 6);

  // ---------- refus : rien n'est gardé, rien n'insiste ----------
  const refuse = async (status, o) => {
    st.override = (req) => (req.method === 'POST' && /registry-entry$/.test(req.url) ? [status, { Error: [{ error_description: 'non' }] }] : null);
    const k = writes();
    const e = await code(w.add({ ...body, id: hex(20 + status), from: 'spend:E3', desc: 'Essence', amount: 41, date: '2026-10-02', ...o }));
    st.override = null;
    return [e, writes() - k];
  };
  const [r1, t1] = await refuse(400);
  assert.deepStrictEqual([r1.code, t1], ['write', 1]);
  assert.strictEqual(tricount.status().stopped, null, 'un refus d\'écrire n\'empêche pas de lire');
  assert.strictEqual(Object.values(w.state.made).filter((m) => m.status === 'sending').length, 0);
  assert.deepStrictEqual((({ code: x, http }, t) => [x, http, t])(...await refuse(429)), ['busy', 429, 1]);
  // le tricount oublié par Tricount : suivi de nouveau, une fois
  st.joined = false;
  const back = await w.add({ ...body, id: hex(40), from: 'spend:E3', desc: 'Essence', amount: 41, date: '2026-10-02' });
  assert.strictEqual(lines().length, 7);
  // session finie : une reconnexion
  st.session = 'finie';
  await w.undo(back.uuid);
  assert.strictEqual(lines().length, 6);
  intact();

  // ---------- un partage inégal : au centime, tel que l'écran l'a montré ----------
  const nine = { id: hex(50), from: 'spend:E3', list: l.id, desc: 'Essence', amount: 9, date: '2026-10-02' };
  const k9 = writes();
  for (const [shares, status, text] of [[{ 'm-moi': 600, 'm-bob': 299 }, 400, /il manque 0,01 €/], [{ 'm-moi': 600, 'm-bob': 301 }, 400, /en trop 0,01 €/], [{}, 400, /pour qui/], [{ 'm-moi': 1000, 'm-bob': -100 }, 400, /invalide/], [{ 'm-moi': 899.5, 'm-bob': 0.5 }, 400, /invalide/], [{ inconnu: 900 }, 409, /membres/]]) {
    const e = await code(w.add({ ...nine, shares }));
    assert.strictEqual(e.status, status);
    assert.match(e.message, text);
  }
  assert.strictEqual(writes(), k9, 'un partage faux ne part pas');
  const six = await w.add({ ...nine, shares: { 'm-moi': 300, 'm-bob': 600 } });
  assert.deepStrictEqual([six.shares, six.differs], [{ 'm-moi': 300, 'm-bob': 600 }, undefined]);
  // les fiches : où elle est, tant qu'elle s'annule ; après un jour, seulement où elle est
  assert.deepStrictEqual((await w.places()).lines['spend:E3'], [{ uuid: six.uuid, title: 'Week-end', undo: true }]);
  clock += UNDO_MS;
  assert.strictEqual((await w.places()).lines['spend:E3'][0].undo, false);
  clock -= UNDO_MS;
  await w.undo(six.uuid);
  assert.strictEqual((await w.places()).lines['spend:E3'], undefined);
  const all = await w.add({ ...nine, id: hex(51), shares: { 'm-moi': 0, 'm-bob': 900 } });
  assert.deepStrictEqual(all.shares, { 'm-bob': 900 }, 'tout pour un autre');
  // retirée dans l'appli par quelqu'un : la fiche propose de nouveau l'ajout
  st.registry.all_registry_entry.pop();
  await tricount.refresh(l.id, { click: true });
  assert.strictEqual((await w.places()).lines['spend:E3'], undefined);
  assert.deepStrictEqual((await w.form('spend:E3')).done, []);
  // Tricount garde un autre partage, même total : dit, et annulable
  st.keeps = (b) => { b.allocations = [{ membership_uuid: 'm-moi', amount: eur('-4.50') }, { membership_uuid: 'm-bob', amount: eur('-4.50') }]; };
  const bent = await w.add({ ...nine, id: hex(52), shares: { 'm-moi': 300, 'm-bob': 600 } });
  st.keeps = null;
  assert.deepStrictEqual([bent.differs, bent.shares], [true, { 'm-moi': 450, 'm-bob': 450 }]);
  await w.undo(bent.uuid);
  // l'opération de la banque, ajoutée à Mes Dépenses après : la fiche de la dépense le sait aussi
  bank.ops = [{ ref: 'z', amount: -9, paidOn: '2026-10-02' }];
  const late = await w.add({ ...nine, id: hex(53), from: 'bank:z', shares: { 'm-moi': 900 } });
  assert.deepStrictEqual(Object.keys((await w.places()).lines), ['bank:z']);
  bank.spent = 'E3';
  assert.deepStrictEqual(Object.keys((await w.places()).lines), ['bank:z', 'spend:E3']);
  assert.strictEqual((await w.form('spend:E3')).done.length, 1);
  await w.undo(late.uuid);
  bank.spent = null;
  assert.strictEqual(lines().length, 6);
  intact();

  // ---------- rien en clair sur le disque, ni dans ce qui est montré ----------
  const raw = fs.readFileSync(path.join(dir, 'tricount-writes.json'), 'utf8');
  assert(!/Pizza|spend:|plain:/.test(raw), 'chiffré en entier');
  assert(!JSON.stringify([await w.form('spend:E1'), a]).includes(LINK));
  // corriger : une ligne seulement (lib/spend-line.js), jamais le tricount, un membre, ni un champ qui en change un
  for (const p of ['/v1/user/42/registry/7', '/v1/user/42/registry/7/registry-entry', '/v1/user/42/registry/7/registry-membership/9', '/v1/user/42/registry/7/registry-entry/9/x']) await assert.rejects(tricount._request('PUT', p, { appId: 'x', body: {} }), /interdite/, p);
  await assert.rejects(tricount._request('PUT', '/v1/user/42/registry/7/registry-entry/9', { appId: 'x', body: { membership_uuid_active: 'm-moi' } }), /interdite/);
  await assert.rejects(tricount._request('POST', '/v1/user/42/registry-synchronization', { appId: 'x', body: { all_registry_active: [{ membership_uuid_active: 'm-moi' }] } }), /interdite/);

  // ---------- « À noter dans Tricount » ----------
  const line = (uuid, desc, amount, date, more = {}) => ({ uuid, desc, amount, date, active: true, kind: 'expense', coherent: true, foreign: false, currency: 'EUR', payer: 'moi', shares: { moi: amount }, updated: '', ...more });
  const op = (ref, label, amount, date) => ({ ref, label, amount: -amount, bookedOn: date, paidOn: null });
  const list = (entries) => [{ id: 'L', title: 'Coloc', me: 'moi', entries }];
  const rent = [line('1', 'Loyer', 300, '2026-10-05'), line('2', 'Loyer', 300, '2026-11-05')];
  const today = '2026-12-23';
  const due = (entries, ops, o) => dueOf({ lists: list(entries), ops, today, ...o });
  const dec = op('d', 'VIREMENT A AGENCE', 300, '2026-12-06');
  const [one] = due(rent, [dec, op('n', 'VIREMENT A AGENCE', 300, '2026-11-06')]);
  assert.deepStrictEqual([one.desc, one.amount, one.date, one.ref, one.title], ['Loyer', 300, '2026-12-06', 'd', 'Coloc']);
  assert.deepStrictEqual(due(rent, [dec], { skipped: { [one.key]: 1 } }), [], 'ignorée pour ce mois');
  assert.deepStrictEqual(due(rent, [dec], { busy: new Set(['d']) }), []);
  assert.deepStrictEqual(due([rent[1]], [dec]), [], 'une fois ne fait pas une habitude');
  assert.deepStrictEqual(due([...rent, line('3', 'Loyer', 300, '2026-12-04')], [dec]), [], 'déjà notée');
  assert.deepStrictEqual(due([...rent, line('3', 'Loyer', 310, '2026-12-04')], [dec]), [], 'déjà notée, autre montant');
  assert.deepStrictEqual(due(rent.map((x) => ({ ...x, payer: 'autre' })), [dec]), [], 'payée par un autre');
  assert.deepStrictEqual(due(rent, [op('d', 'MAGASIN', 300, '2026-12-20')]), [], 'un autre jour, un autre nom');
  assert.strictEqual(due(rent, [op('d', 'PRLV LOYER', 300, '2026-12-20')]).length, 1, 'un autre jour, le même mot');
  assert.deepStrictEqual(due(rent, [op('d', 'VIREMENT A AGENCE', 299.99, '2026-12-06')]), []);
  assert.strictEqual(due(rent, [dec, op('d2', 'VIREMENT A AGENCE', 300, '2026-12-05')]).length, 1, 'une par mois');
  assert.deepStrictEqual(due(rent, [{ ...dec, amount: 300 }]), [], 'une rentrée');
  // plusieurs mois oubliés : la dernière ligne porte le mois, les autres non ; trois débits sans ligne
  const net = [line('n1', 'Netéo', 13.99, '2026-07-08'), line('n2', 'Netéo', 13.99, '2026-08-08'), line('n3', 'Netéo septembre', 13.99, '2026-09-09')];
  const netOps = [['o7', '2026-07-08'], ['o8', '2026-08-08'], ['o9', '2026-09-08'], ['o10', '2026-10-08'], ['o11', '2026-11-09'], ['o12', '2026-12-08']].map(([r, d]) => op(r, 'CARTE NETEO.COM', 13.99, d));
  const seen = (x) => x.map((y) => [y.ref, y.desc]);
  assert.deepStrictEqual(seen(due(net, netOps)), [['o12', 'Netéo décembre'], ['o11', 'Netéo novembre'], ['o10', 'Netéo octobre']]);
  assert.deepStrictEqual(seen(due(net, netOps.slice(3))), [['o12', 'Netéo décembre'], ['o11', 'Netéo novembre'], ['o10', 'Netéo octobre']], 'la banque ne remonte pas avant');
  assert.deepStrictEqual(seen(due(net.map((x) => ({ ...x, desc: 'Netéo' })), netOps)).map((x) => x[1]), ['Netéo', 'Netéo', 'Netéo'], 'sans mois dans le nom, aucun n\'est ajouté');
  // noter décembre d'abord ne cache pas octobre et novembre ; ignorer novembre non plus
  const decNoted = [...net, line('w', 'Netéo décembre', 13.99, '2026-12-08')];
  assert.deepStrictEqual(seen(due(decNoted, netOps, { wrote: new Set(['w']) })), [['o11', 'Netéo novembre'], ['o10', 'Netéo octobre']]);
  assert.deepStrictEqual(due(net, netOps, { skipped: { [due(net, netOps)[1].key]: 1 } }).map((x) => x.ref), ['o12', 'o10']);
  // novembre noté d'ici, octobre ignoré ou pas encore : décembre reste proposé
  assert.deepStrictEqual(due([...net, line('w', 'Netéo novembre', 13.99, '2026-11-09')], netOps, { wrote: new Set(['w']) }).map((x) => x.ref), ['o12', 'o10']);
  // il a repris lui-même en décembre : un vieux trou ne revient pas
  assert.deepStrictEqual(due(decNoted, netOps).map((x) => x.ref), ['o11']);
  // arrêté, puis un débit isolé bien plus tard
  assert.deepStrictEqual(due(net, [...netOps.slice(0, 3), netOps[5]]), [], 'plus débité entre-temps');
  // un mois noté autrement : par un autre, ou sous un autre nom
  assert.deepStrictEqual(due([...net, line('x', 'Netéo octobre', 13.99, '2026-10-10', { payer: 'autre' })], netOps).map((x) => x.ref), ['o12', 'o11']);
  assert.deepStrictEqual(due([...net, line('x', 'Séries du mois', 13.99, '2026-10-08')], netOps).map((x) => x.ref), ['o12', 'o11']);
  // deux abonnements au même prix, le même jour : chacun les siens, et celui qu'il ne partage pas n'est jamais proposé
  const mus = ['10', '11', '12'].map((mo) => op('m' + mo, 'CARTE MUZIKO', 13.99, `2026-${mo}-08`));
  assert.deepStrictEqual(due(net, [...mus, ...netOps]).map((x) => x.ref), ['o12', 'o11', 'o10']);
  assert.deepStrictEqual(due(net, [...netOps.slice(0, 3), ...mus]), [], 'l\'autre abonnement ne prend pas sa place');
  const sepa = (x) => x.map((o) => ({ ...o, label: o.label.replace('CARTE', 'PRLV SEPA') }));
  assert.deepStrictEqual(due(net, sepa([...netOps.slice(0, 3), ...mus])), [], '« PRLV SEPA » n\'est pas un nom');
  assert.strictEqual(due(net, sepa(netOps)).length, 3);
  // le mois et l'année suivent, la casse reste ; un nom qui n'est qu'un mois
  const box = [line('1', 'Box Novembre 2026', 30, '2026-11-03'), line('2', 'Box Décembre 2026', 30, '2026-12-03')];
  assert.deepStrictEqual(dueOf({ lists: list(box), ops: [op('j', 'BOX', 30, '2027-01-04')], today: '2027-01-05' }).map((x) => x.desc), ['Box Janvier 2027']);
  const only = [line('1', 'Octobre', 30, '2026-10-03'), line('2', 'Novembre', 30, '2026-11-03')];
  assert.deepStrictEqual(due(only, [op('z', 'BOX', 30, '2026-12-03')]), [], 'deux noms différents ne font pas une habitude');
  // de bout en bout, par la banque
  st.registry.all_registry_entry.push(...[['l1', '2026-10-05'], ['l2', '2026-11-05']].map(([u, day]) => entry(u, { description: 'Loyer', category: 'RENT_AND_UTILITIES', date: `${day} 11:00:00.000000`, amount: eur('-300.00'), membership_owned: MOI, allocations: [[MOI, eur('-100.00')], [BOB, eur('-200.00')]] })));
  await tricount.refresh(l.id, { click: true });
  bank.ops = [dec];
  const [p] = await w.due();
  bank.paid = async () => ({ name: 'Agence', amount: 300, date: '2026-12-06', remoteId: null });
  const form = await w.form('due:' + p.key);
  assert.deepStrictEqual([form.from, form.draft.desc, form.draft.list], ['bank:d', 'Loyer', l.id]);
  await w.skip(p.key);
  assert.deepStrictEqual(await w.due(), []);
  await w.skip(p.key, true);
  assert.strictEqual((await w.due()).length, 1);
  await w.add({ id: hex(60), from: 'bank:d', list: l.id, ...form.draft, weights: { 'm-moi': 10000, 'm-bob': 20000 } });
  assert.strictEqual(lines().at(-1).category, 'RENT_AND_UTILITIES', 'la catégorie de la dernière fois');
  assert.deepStrictEqual(await w.due(), []);
  bank.readable = async () => { throw new Error('verrouillée'); };
  assert.deepStrictEqual(await w.due(), []);

  server.close();
  server.closeAllConnections();
  console.log('ajouter au Tricount OK');
})().catch((e) => { console.error(e); process.exit(1); });
