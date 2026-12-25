// Un faux Tricount (l'API privée décrite par elrandar/tricount-api), jamais le vrai.
'use strict';
const http = require('http');
const assert = require('assert');

const LINK = 'tFAUXlien123456789';
const URL_OK = `https://tricount.com/${LINK}`;
const eur = (v) => ({ currency: 'EUR', value: v });
const member = (uuid, name) => ({ RegistryMembershipNonUser: { id: 1, uuid, status: 'ACTIVE', alias: { display_name: name, pointer: { type: 'UUID', value: uuid, name } } } });
const MOI = member('m-moi', 'Testeur');
const BOB = member('m-bob', 'Bob <img src=x>');
const entry = (uuid, o) => ({
  RegistryEntry: {
    id: 1, uuid, status: 'ACTIVE', type: 'MANUAL', type_transaction: 'NORMAL', exchange_rate: '1', category: 'UNCATEGORIZED', category_custom: null, attachment: [],
    created: '2026-12-22 15:02:05.681182', updated: '2026-12-22 15:02:05.681182', date: '2026-12-22 15:01:46.663000',
    amount_local: o.amount, ...o, allocations: o.allocations.map(([m, v, local]) => ({ membership: m, amount: v, amount_local: local || v, type: 'AMOUNT' })),
  },
});
function sample() {
  return {
    id: 7, uuid: 'reg-1', title: 'Week-end', currency: 'EUR', status: 'READ_WRITE', public_identifier_token: LINK, membership_uuid_active: null,
    memberships: [MOI, BOB],
    all_registry_entry: [
      entry('e-pizza', { description: 'Pizza', amount: eur('-20.00'), membership_owned: MOI, allocations: [[BOB, eur('-10.00')], [MOI, eur('-10.00')]] }),
      entry('e-courses', { description: 'Courses', amount: eur('-30.00'), membership_owned: BOB, allocations: [[BOB, eur('-20.00')], [MOI, eur('-10.00')]] }),
      entry('e-rendu', { description: 'Remboursement', type_transaction: 'BALANCE', amount: eur('5.00'), membership_owned: BOB, allocations: [[MOI, eur('5.00')], [BOB, eur('0')]] }),
      entry('e-taxi', {
        description: 'Taxi', amount: eur('-10.20'), amount_local: { currency: 'USD', value: '-12.00' }, exchange_rate: '0.85', membership_owned: MOI,
        allocations: [[BOB, eur('-5.10'), { currency: 'USD', value: '-6.00' }], [MOI, eur('-5.10'), { currency: 'USD', value: '-6.00' }]],
      }),
      entry('e-nuit', { description: 'Bar', date: '2026-12-22 23:30:00.000000', amount: eur('-8.00'), membership_owned: MOI, allocations: [[MOI, eur('-8.00')]] }),
      entry('e-bob', { description: 'Cadeau', amount: eur('-9.00'), membership_owned: BOB, allocations: [[BOB, eur('-9.00')]] }),
    ],
  };
}

// ---------- un faux Tricount : un UUID ne s'enregistre qu'une fois, une session se renouvelle par le jeton d'appareil ----------
function fake() {
  // joined : le tricount est synchronisé ; made : id de création → uuid ; dead : uuid retirés ; lose : 'before' (la demande se
  // perd), 'after' (elle arrive, la réponse se perd)
  const st = { registry: sample(), seen: [], installs: new Map(), session: null, n: 0, override: null, joined: false, active: null, authors: new Map(), made: new Map(), dead: new Set(), lose: null };
  const line = (uuid) => st.registry.all_registry_entry.find((x) => x.RegistryEntry.uuid === uuid);
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      const auth = req.headers['x-bunq-client-authentication'];
      st.seen.push({ method: req.method, path: u.pathname, login: Boolean(auth) && req.method === 'POST', ua: req.headers['user-agent'], app: req.headers['app-id'], body });
      const out = (code, o, h = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...h }); res.end(typeof o === 'string' ? o : JSON.stringify(o)); };
      const no = (code, msg) => out(code, { Error: [{ error_description: msg }] });
      const forced = st.override && st.override(req, u);
      if (forced) return out(...forced);
      if (req.method === 'POST' && u.pathname === '/v1/session-registry-installation') {
        const b = JSON.parse(body);
        const known = st.installs.get(b.app_installation_uuid);
        if (known && auth !== known.device) return no(400, 'Cannot register device. The provided UUID is already in use.');
        if (!known && auth) return no(403, 'Insufficient authentication');
        const inst = known || { device: 'DEVICE-secret-' + ++st.n, key: b.client_public_key };
        assert.strictEqual(b.client_public_key, inst.key, 'la reconnexion renvoie la même clé');
        st.installs.set(b.app_installation_uuid, inst);
        st.session = 'SESSION-secret-' + ++st.n;
        return out(200, { Response: [{ Id: { id: 1 } }, { TokenDevice: { token: inst.device } }, { Token: { token: st.session } }, { UserPerson: { id: 42, session_timeout: 604800 } }] });
      }
      // le membre de cette installation : ceux d'avant perdent leur nom si toute la liste ne part pas avec
      if (req.method === 'PUT' && u.pathname === '/v1/user/42/registry/7') {
        if (auth !== st.session) return no(401, 'Insufficient authentication');
        if (!st.joined) return no(404, 'Registry with id 7 not found');
        const b = JSON.parse(body);
        const all = st.registry.memberships.map((m) => m.RegistryMembershipNonUser);
        assert.deepStrictEqual(Object.keys(b).sort(), ['membership_uuid_active', 'memberships']);
        assert.deepStrictEqual(b.memberships.map((m) => m.uuid), all.map((m) => m.uuid), 'tous les membres');
        for (const [i, m] of b.memberships.entries()) { all[i].alias.display_name = m.alias.name; all[i].alias.pointer.name = m.alias.name; }
        st.renames?.(all);
        st.active = b.membership_uuid_active;
        return out(200, { Response: [{ Id: { id: 7 } }] });
      }
      const write = /^\/v1\/user\/42\/registry(-synchronization|\/7\/registry-entry(?:\/(\d+))?)$/.exec(u.pathname);
      if (write && ((req.method === 'POST' && !write[2]) || (['DELETE', 'PUT'].includes(req.method) && write[2]))) {
        if (auth !== st.session) return no(401, 'Insufficient authentication');
        const b = body ? JSON.parse(body) : {};
        assert(!/membership_uuid_active|memberships/.test(body), 'rien qui change un membre');
        if (write[1] === '-synchronization') {
          assert.deepStrictEqual(b, { all_registry_active: [{ public_identifier_token: LINK }], all_registry_archived: [], all_registry_deleted: [] }, 'ce seul tricount');
          st.joined = true;
          st.active = st.registry.memberships[0].RegistryMembershipNonUser.uuid; // d'office, à chaque fois : le premier (vu le 25 décembre 2026)
          return out(200, { Response: [{ RegistrySynchronization: { all_registry_active: [] } }] });
        }
        if (!st.joined) return no(404, 'Registry with id 7 not found');
        const lose = st.lose;
        st.lose = null;
        if (lose === 'before') return no(503, 'perdu');
        let id = Number(write[2]);
        if (req.method === 'POST') {
          const back = b.type_transaction === 'BALANCE'; // un remboursement : positif, l'autre reçoit tout, celui qui paie à 0
          if (back) { b.category = 'UNCATEGORIZED'; assert.ok(Number(b.amount.value) > 0 && b.allocations.length === 2 && b.allocations[0].amount.value === b.amount.value && b.allocations[1].membership_uuid === b.membership_uuid_owner && Number(b.allocations[1].amount.value) === 0, body); }
          assert.deepStrictEqual(Object.keys(b).sort(), ['allocations', 'amount', 'category', 'date', 'description', 'membership_uuid_owner', 'status', 'type_transaction', 'uuid']);
          id = 9000 + ++st.n;
          if (!line(b.uuid) && !st.dead.has(b.uuid)) { // un uuid connu : le premier contenu reste ; retiré : il ne revient pas
            st.keeps?.(b); // Tricount garde autre chose que ce qu'il a reçu
            const who = (x) => st.registry.memberships.find((m) => m.RegistryMembershipNonUser.uuid === x);
            st.made.set(id, b.uuid);
            st.authors.set(b.uuid, st.active); // ce que dit la notification au groupe
            st.registry.all_registry_entry.push(entry(b.uuid, { id, type_transaction: b.type_transaction, description: b.description, date: b.date, category: b.category, amount: b.amount, membership_owned: who(b.membership_uuid_owner), allocations: b.allocations.map((a) => [who(a.membership_uuid), a.amount]) }));
          }
        } else if (req.method === 'PUT') { // les champs envoyés seulement ; le reste garde sa valeur
          const x = line(st.made.get(id))?.RegistryEntry;
          assert(x, 'seulement une ligne créée ici');
          assert.deepStrictEqual(Object.keys(b).filter((k) => k !== 'date').sort(), ['allocations', 'amount', 'description', 'membership_uuid_owner', 'status', 'type_transaction']);
          assert.strictEqual(b.type_transaction, x.type_transaction, 'une dépense reste une dépense');
          const sum = b.allocations.reduce((n, a) => n + Math.round(a.amount.value * 100), 0);
          assert.strictEqual(sum, Math.round(b.amount.value * 100), 'le partage tombe juste');
          st.keeps?.(b);
          const who = (u) => st.registry.memberships.find((m) => m.RegistryMembershipNonUser.uuid === u);
          Object.assign(x, { description: b.description, amount: b.amount, amount_local: b.amount, ...(b.date ? { date: b.date } : {}), membership_owned: who(b.membership_uuid_owner), allocations: b.allocations.map((a) => ({ membership: who(a.membership_uuid), amount: a.amount, amount_local: a.amount, type: 'AMOUNT' })) });
        } else {
          const gone = st.made.get(id);
          assert(gone, 'seulement une ligne créée ici');
          st.dead.add(gone);
          st.registry.all_registry_entry = st.registry.all_registry_entry.filter((x) => x.RegistryEntry.uuid !== gone);
        }
        return lose ? no(503, 'perdu') : out(200, { Response: [{ Id: { id } }] });
      }
      if (req.method !== 'GET' || u.pathname !== '/v1/user/42/registry') return no(405, 'interdit au faux Tricount');
      if (auth !== st.session) return no(401, 'Insufficient authentication');
      return out(200, { Response: u.searchParams.get('public_identifier_token') === LINK ? [{ Registry: st.registry }] : [] });
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ st, server, base: `http://127.0.0.1:${server.address().port}` })));
}

module.exports = { LINK, URL_OK, eur, member, MOI, BOB, entry, sample, fake };
