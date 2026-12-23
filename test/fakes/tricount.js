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
  const st = { registry: sample(), seen: [], installs: new Map(), session: null, n: 0, override: null };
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
      if (req.method !== 'GET' || u.pathname !== '/v1/user/42/registry') return no(405, 'interdit au faux Tricount');
      if (auth !== st.session) return no(401, 'Insufficient authentication');
      return out(200, { Response: u.searchParams.get('public_identifier_token') === LINK ? [{ Registry: st.registry }] : [] });
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ st, server, base: `http://127.0.0.1:${server.address().port}` })));
}

module.exports = { LINK, URL_OK, eur, member, MOI, BOB, entry, sample, fake };
