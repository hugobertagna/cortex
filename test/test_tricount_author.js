// Qui le groupe voit comme auteur d'une ligne (`_be` de lib/tricount.js) : la synchronisation relie l'installation au premier membre,
// Cortex y met celui que l'utilisateur a choisi, sans jamais changer un nom. Faux Tricount : tout est inventé.
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const [repo, scratch] = require('./env').args;
const { Tricount } = require(repo + '/lib/tricount');
const { fake, URL_OK, MOI, BOB, member } = require('./fakes/tricount');

const LEA = member('m-lea', ' Léa  \u200e(dite « L ») ' + 'x'.repeat(70)); // affiché plus court : renvoyé tel quel
let n = 0;
async function scene(change = () => {}) {
  const { st, server, base } = await fake();
  st.registry.memberships = [BOB, MOI, LEA].map((m) => structuredClone(m)); // l'utilisateur n'est pas le premier
  change(st);
  const t = new Tricount({ dir: fs.mkdtempSync(path.join(scratch, 'tri-author-')), base });
  const { id } = await t.add(URL_OK, { click: true });
  t.choose(id, 'm-moi');
  const add = async (look = () => {}) => { const uuid = crypto.randomUUID(); const r = await t.addEntry(id, { uuid, desc: 'Essai ' + ++n, amount: 1, shares: { 'm-moi': 100 }, day: '2026-12-25', category: 'OTHER' }, look); return { uuid, ...r }; };
  const puts = () => st.seen.filter((x) => x.method === 'PUT' && /registry\/7$/.test(x.path)).length;
  const people = () => JSON.stringify(st.registry.memberships);
  return { st, t, id, add, puts, people, was: people(), close: () => { server.close(); server.closeAllConnections(); } };
}
const code = async (p) => { try { await p; } catch (e) { return e; } throw new Error('aucune erreur'); };

(async () => {
  // ---------- l'auteur est lui, pas le premier ; une fois ; aucun nom ne bouge ----------
  let s = await scene();
  assert.strictEqual(s.puts(), 0, 'lire et choisir son nom n\'écrit rien');
  const a = await s.add();
  assert.strictEqual(s.st.authors.get(a.uuid), 'm-moi');
  await s.add();
  assert.deepStrictEqual([s.puts(), s.people()], [1, s.was]);
  // Tricount l'a oublié : resynchronisé, donc relié au premier ; remis avant la ligne
  s.st.joined = false;
  const b = await s.add();
  assert.deepStrictEqual([s.st.authors.get(b.uuid), s.puts(), s.people()], ['m-moi', 2, s.was]);
  // un autre choix, plus tard
  s.t.choose(s.id, 'm-lea');
  const c = await s.t.addEntry(s.id, { uuid: crypto.randomUUID(), desc: 'Autre', amount: 1, shares: { 'm-lea': 100 }, day: '2026-12-25', category: 'OTHER' }, () => {});
  assert.deepStrictEqual([s.st.authors.get(c.entry.uuid), s.people()], ['m-lea', s.was]);
  assert(!fs.readFileSync(s.t.file, 'utf8').includes('x'.repeat(70)), 'les noms entiers restent en mémoire');
  s.close();
  // une installation d'avant, déjà synchronisée
  s = await scene();
  s.t.choose(s.id, 'm-bob');
  await s.t._join(s.t._list(s.id));
  delete s.t._list(s.id).as;
  s.t.choose(s.id, 'm-moi');
  assert.strictEqual(s.st.authors.get((await s.add()).uuid), 'm-moi');
  s.close();

  // ---------- un nom changé par quelqu'un juste avant : c'est le nouveau qui repart ----------
  s = await scene();
  const alias = s.st.registry.memberships[0].RegistryMembershipNonUser.alias;
  alias.display_name = alias.pointer.name = 'Bob Neuf';
  await s.add();
  assert.strictEqual(alias.display_name, 'Bob Neuf');
  s.close();

  // ---------- refusé : la ligne part comme avant, et ce n'est plus demandé ----------
  s = await scene();
  s.st.override = (req) => (req.method === 'PUT' && /registry\/7$/.test(req.url) ? [400, {}] : null);
  const d = await s.add();
  await s.add();
  assert.deepStrictEqual([s.st.authors.get(d.uuid), s.puts(), s.t.state.stopped, s.people()], ['m-bob', 1, null, s.was]);
  s.close();

  // ---------- Tricount change un nom malgré tout : arrêté avant la ligne, plus jamais refait ----------
  s = await scene((st) => { st.renames = (all) => { all[0].alias.display_name = 'tricount participant'; }; });
  const lines = s.st.registry.all_registry_entry.length;
  assert.match((await code(s.add())).message, /membres de ce tricount viennent de changer/);
  assert.strictEqual(s.st.registry.all_registry_entry.length, lines);
  await s.add();
  assert.strictEqual(s.puts(), 1);
  s.close();

  // ---------- un membre avec un réglage que Cortex ne sait pas redire : jamais demandé ----------
  for (const odd of [{ auto_add_card_transaction: 'ALL' }, { status: 'INACTIVE' }, { setting: { auto_add_card_transaction: 'ACTIVE' } }]) {
    s = await scene((st) => { Object.assign(st.registry.memberships[2].RegistryMembershipNonUser, odd); });
    await s.add();
    assert.strictEqual(s.puts(), 0, JSON.stringify(odd));
    s.close();
  }

  // ---------- la demande elle-même : les deux champs ensemble, rien d'autre ----------
  s = await scene();
  const one = { uuid: 'm-moi', alias: { name: 'Testeur' } };
  for (const body of [{ membership_uuid_active: 'm-moi' }, { memberships: [one] }, { membership_uuid_active: 'm-moi', memberships: [] }, { membership_uuid_active: 'm-moi', memberships: [{ uuid: 'm-moi' }] }, { membership_uuid_active: 'm-moi', memberships: [one], title: 'x' }, { membership_uuid_active: 'm-moi', memberships: [one], deleted_membership_ids: [1] }]) {
    await assert.rejects(s.t._request('PUT', '/v1/user/42/registry/7', { appId: 'x', body }), /interdite/, JSON.stringify(body));
  }
  s.close();
  console.log('auteur d\'une ligne Tricount : OK');
})().catch((e) => { console.error(e); process.exit(1); });
