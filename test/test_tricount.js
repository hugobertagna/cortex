// Tricount (lib/tricount.js) : la lecture d'un tricount par son lien de partage. Un seul enregistrement, réutilisé,
// reconnexion par le jeton d'appareil, jamais d'écriture ni de synchronisation, refus = arrêt, format changé = erreur
// claire, lien et jetons chiffrés et jamais rendus. Sur un faux Tricount local, jamais le vrai.
process.env.TZ = 'Europe/Paris';
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const { args: [repo, scratch] } = require('./env');
const T = require(repo + '/lib/tricount');
const { Tricount, parseLink, readRegistry, mine } = T;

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
const code = (c) => (e) => { assert.strictEqual(e.code, c, `${e.code} : ${e.message}`); assert(!/secret|tFAUX/.test(e.message), 'aucun secret dans une erreur'); return true; };
const posts = (st) => st.seen.filter((s) => s.method === 'POST');

(async () => {
  // ---- le lien ----
  assert.strictEqual(parseLink(URL_OK), LINK);
  assert.strictEqual(parseLink(`Rejoins mon tricount : https://www.tricount.com/fr/${LINK}?utm=1 !`), LINK);
  for (const bad of ['', 'bonjour', 'http://tricount.com/' + LINK, 'https://tricount.com.evil.test/' + LINK, 'https://evil.test/tricount.com/' + LINK, 'https://a@tricount.com/' + LINK, 'https://tricount.com/', 'https://tricount.com/tarifs', `https://tricount.com/${LINK}/../x`]) {
    assert.throws(() => parseLink(bad), code('link'), bad);
  }

  // ---- ce qui est lu, et ce que chaque dépense est pour l'utilisateur ----
  const reg = readRegistry({ Response: [{ Registry: sample() }] }, LINK);
  const by = Object.fromEntries(reg.entries.map((e) => [e.uuid, e]));
  assert.strictEqual(reg.entries.length, 6);
  assert.strictEqual(by['e-pizza'].key, 'reg-1:e-pizza');
  assert.deepStrictEqual(by['e-courses'].shares, { 'm-bob': 20, 'm-moi': 10 });
  assert.strictEqual(by['e-nuit'].date, '2026-12-23', 'heure UTC de Tricount → jour local');
  assert.strictEqual(by['e-taxi'].foreign, true);
  assert.deepStrictEqual(by['e-taxi'].local, { amount: 12, currency: 'USD' });
  const m = (id) => mine(by[id], 'm-moi');
  assert.deepStrictEqual(m('e-pizza'), { kind: 'paid', amount: 20, myShare: 10 });
  assert.deepStrictEqual(m('e-courses'), { kind: 'owed', amount: 10, myShare: null });
  assert.deepStrictEqual(m('e-nuit'), { kind: 'paid', amount: 8, myShare: null }, 'tout pour moi : pas de partage');
  assert.deepStrictEqual(m('e-bob'), { kind: 'none' }, 'rien pour moi');
  assert.deepStrictEqual(m('e-rendu'), { kind: 'check', why: 'refund', amount: null, myShare: null }, 'un remboursement n\'est jamais prêt');
  assert.deepStrictEqual(m('e-taxi'), { kind: 'check', why: 'currency', amount: null, myShare: null });
  const one = (o) => { const r = sample(); Object.assign(r.all_registry_entry[0].RegistryEntry, o); return mine(readRegistry({ Response: [{ Registry: r }] }, LINK).entries[0], 'm-moi'); };
  assert.strictEqual(one({ type_transaction: 'INCOME', amount: eur('20.00') }).why, 'income');
  assert.strictEqual(one({ type_transaction: 'NOUVEAU' }).why, 'type');
  assert.strictEqual(one({ amount: eur('20.00') }).why, 'amounts', 'une dépense positive : signe inattendu');
  assert.strictEqual(one({ amount: eur('-21.00') }).why, 'amounts', 'les parts ne font pas le total');
  assert.deepStrictEqual(one({ status: 'DELETED' }), { kind: 'none' });
  { const r = sample(); r.currency = 'CHF'; assert.strictEqual(mine(readRegistry({ Response: [{ Registry: r }] }, LINK).entries[0], 'm-moi').why, 'currency'); }

  // ---- un format changé : une erreur, jamais une liste vide ----
  const broken = {
    'pas de Response': () => ({}),
    'autre objet': () => ({ Response: [{ Autre: {} }] }),
    'sans dépenses': (r) => { delete r.all_registry_entry; },
    'dépenses renommées': (r) => { r.all_registry_entry = {}; },
    'sans membres': (r) => { r.memberships = []; },
    'membre sans nom': (r) => { r.memberships = [{ X: { uuid: 'a' } }]; },
    'montant en nombre': (r) => { r.all_registry_entry[1].RegistryEntry.amount = -30; },
    'montant illisible': (r) => { r.all_registry_entry[1].RegistryEntry.amount = eur('-3e1'); },
    'date illisible': (r) => { r.all_registry_entry[1].RegistryEntry.date = '22/12/2026'; },
    'jour impossible': (r) => { r.all_registry_entry[1].RegistryEntry.date = '2026-13-45 10:00:00'; },
    'sans parts': (r) => { delete r.all_registry_entry[1].RegistryEntry.allocations; },
    'sans payeur': (r) => { delete r.all_registry_entry[1].RegistryEntry.membership_owned; },
    'sans identifiant': (r) => { delete r.all_registry_entry[1].RegistryEntry.uuid; },
    'identifiant deux fois': (r) => { r.all_registry_entry.push(r.all_registry_entry[0]); },
    'un autre tricount': (r) => { r.public_identifier_token = 'tAUTRE12345678'; },
  };
  for (const [name, f] of Object.entries(broken)) {
    const r = sample();
    const json = f(r) || { Response: [{ Registry: r }] };
    assert.throws(() => readRegistry(json, LINK), code('format'), name);
  }
  assert.throws(() => readRegistry({ Response: [] }, LINK), code('gone'));
  { const r = sample(); r.all_registry_entry = []; assert.deepStrictEqual(readRegistry({ Response: [{ Registry: r }] }, LINK).entries, [], 'un tricount vraiment vide'); }

  // ---- brancher : un enregistrement, une lecture ----
  const { st, server, base } = await fake();
  const dir = path.join(scratch, 'tricount');
  let clock = Date.parse('2026-12-22T17:00:00Z');
  const open = () => new Tricount({ dir, base, now: () => clock });
  let t = open();
  assert.deepStrictEqual(t.status().lists, []);
  assert.strictEqual(fs.existsSync(path.join(dir, 'tricount.json')), false, 'rien d\'écrit ni d\'envoyé avant le geste');
  await assert.rejects(t.add('https://evil.test/' + LINK), code('link'));
  assert.strictEqual(st.seen.length, 0);
  const [a, b] = await Promise.all([t.add(URL_OK), t.add(URL_OK)]); // double clic
  assert.strictEqual(a.id, b.id);
  assert.strictEqual(t.status().lists.length, 1);
  assert.strictEqual(posts(st).length, 1, 'un seul enregistrement');
  assert(st.seen.every((s) => s.ua === T.USER_AGENT && s.app));
  assert.strictEqual(JSON.parse(posts(st)[0].body).client_public_key.includes('BEGIN RSA PUBLIC KEY'), true);
  const view = t.status().lists[0];
  assert.deepStrictEqual([view.title, view.me, view.members.length], ['Week-end', null, 2]);
  assert.throws(() => t.choose(view.id, 'inconnu'), (e) => e.status === 400);
  t.choose(view.id, 'm-moi');
  assert.strictEqual(t.entries(view.id).length, 6);

  // ---- rien de secret : ni sur le disque en clair, ni rendu à la page ----
  const file = path.join(dir, 'tricount.json');
  const raw = fs.readFileSync(file, 'utf8');
  assert(!/DEVICE-secret|SESSION-secret|tFAUX|BEGIN RSA/.test(raw), 'chiffré (ou « plain: » en base64 hors de Windows)');
  if (process.platform === 'win32') assert(/dpapi:/.test(raw) && !/plain:/.test(raw));
  else assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
  const shown = JSON.stringify([t.status(), t.entries(view.id)]);
  assert(!/secret|tFAUX|dpapi:|plain:|"link"|"install"/.test(shown));

  // ---- relancé : la même installation, la même session ----
  t = open();
  assert.strictEqual(t.status().lists[0].me, 'm-moi');
  await t.refresh(view.id);
  assert.strictEqual(posts(st).length, 1);

  // ---- lecture automatique : une fois par jour au plus, même ratée ----
  let n = st.seen.length;
  assert.strictEqual(await t.refreshDue(), 0);
  assert.strictEqual(st.seen.length, n, 'déjà lue aujourd\'hui');
  clock += 25 * 3600e3;
  st.registry.all_registry_entry.pop();
  assert.strictEqual(await t.refreshDue(), 1);
  assert.strictEqual(t.entries(view.id).length, 5);
  clock += 25 * 3600e3;
  st.override = () => [503, 'en panne'];
  n = st.seen.length;
  await t.refreshDue();
  await t.refreshDue();
  assert.strictEqual(st.seen.length, n + 1, 'une seule tentative');
  assert.strictEqual(t.status().lists[0].errorCode, 'busy');
  assert.strictEqual(t.status().stopped, null, 'une panne passagère n\'arrête rien');
  assert.strictEqual(t.entries(view.id).length, 5, 'la dernière lecture est gardée');
  st.override = null;

  // ---- session finie : reconnexion par le jeton d'appareil, pas un nouvel enregistrement ----
  clock += 8 * 86400e3;
  st.session = 'SESSION-secret-finie';
  await t.refresh(view.id);
  assert.strictEqual(st.installs.size, 1);
  assert.deepStrictEqual(posts(st).map((p) => p.login), [false, true]);
  assert.strictEqual(t.status().lists[0].error, null);
  // finie plus tôt que prévu : refusée une fois, reconnectée, relue
  st.session = 'SESSION-secret-coupee';
  n = st.seen.length;
  await t.refresh(view.id);
  assert.deepStrictEqual(st.seen.slice(n).map((s) => s.method), ['GET', 'POST', 'GET']);
  assert.strictEqual(st.installs.size, 1);

  // ---- format changé : dit, et la dernière lecture gardée ----
  const good = st.registry;
  st.registry = { ...good, all_registry_entry: undefined };
  await assert.rejects(t.refresh(view.id), code('format'));
  assert.strictEqual(t.entries(view.id).length, 5);
  assert.strictEqual(t.status().lists[0].errorCode, 'format');
  st.registry = good;
  st.override = (req) => (req.method === 'GET' ? [200, '<html>'] : null);
  await assert.rejects(t.refresh(view.id), code('format'));
  st.override = (req) => (req.method === 'GET' ? [200, JSON.stringify({ Response: [], x: 'a'.repeat(T.MAX_BYTES) })] : null);
  await assert.rejects(t.refresh(view.id), code('format'), 'réponse trop lourde');
  st.override = () => [302, '', { Location: 'http://127.0.0.1:1/' }];
  await assert.rejects(t.refresh(view.id), code('refused'), 'une redirection n\'est pas suivie');
  st.override = null;
  await t.refresh(view.id, { click: true });
  assert.strictEqual(t.status().stopped, null, 'un clic qui marche lève l\'arrêt');

  // ---- le membre choisi a disparu : on redemande ----
  st.registry = { ...good, memberships: [BOB] };
  await t.refresh(view.id);
  assert.strictEqual(t.status().lists[0].me, null);
  st.registry = good;
  await t.refresh(view.id);
  t.choose(view.id, 'm-moi');

  // ---- version refusée : arrêt, dit, gardé après un redémarrage ; seul un clic réessaie, une fois ----
  st.override = () => [422, '{"Error":[{"error_description":"Please update your app"}]}'];
  n = st.seen.length;
  await assert.rejects(t.refresh(view.id), (e) => code('version')(e) && /à la main/.test(e.message));
  assert.strictEqual(st.seen.length, n + 1);
  t = open();
  assert.strictEqual(t.status().stopped.code, 'version');
  clock += 25 * 3600e3;
  assert.strictEqual(await t.refreshDue(), 0);
  await assert.rejects(t.refresh(view.id), code('version'));
  await assert.rejects(t.add('https://tricount.com/tUNAUTRE12345678'), code('version'));
  assert.strictEqual(st.seen.length, n + 1, 'arrêté : plus aucune requête');
  await assert.rejects(t.refresh(view.id, { click: true }), code('version'));
  assert.strictEqual(st.seen.length, n + 2, 'un clic = un essai');

  // ---- accès refusé partout : une reconnexion essayée, puis arrêt, jamais un nouvel enregistrement ----
  st.override = () => [403, '{}'];
  n = st.seen.length;
  await assert.rejects(t.refresh(view.id, { click: true }), code('refused'));
  assert.deepStrictEqual(st.seen.slice(n).map((s) => s.method), ['GET', 'POST']);
  assert(st.seen.slice(n).every((s) => s.method === 'GET' || s.login));
  assert.strictEqual(st.installs.size, 1);
  st.override = null;
  await t.refresh(view.id, { click: true });
  assert.strictEqual(t.status().stopped, null);

  // ---- un enregistrement refusé : un seul essai, rien de gardé ----
  {
    const other = await fake();
    other.st.override = () => [403, '{}'];
    const x = new Tricount({ dir: path.join(scratch, 'refus'), base: other.base, now: () => clock });
    await assert.rejects(x.add(URL_OK), code('refused'));
    await assert.rejects(x.add(URL_OK), code('refused'));
    assert.strictEqual(other.st.seen.length, 1, 'arrêté après le refus');
    assert.deepStrictEqual(x.status().lists, []);
    other.st.override = null;
    await x.add(URL_OK, { click: true });
    assert.strictEqual(x.status().lists.length, 1);
    other.server.close();
  }

  // ---- lien mort : ce tricount seulement ; retirer efface le lien et la copie, garde l'installation ----
  await assert.rejects(t.add('https://tricount.com/tUNAUTRE12345678'), code('gone'));
  assert.strictEqual(t.status().stopped, null);
  assert.strictEqual(t.status().lists.length, 1);
  t.remove(view.id);
  assert.deepStrictEqual(t.status().lists, []);
  assert(!/Pizza|Week-end/.test(fs.readFileSync(file, 'utf8')));
  assert.throws(() => t.entries(view.id), (e) => e.status === 404);
  await t.add(URL_OK);
  assert.strictEqual(st.installs.size, 1);

  // retiré pendant sa lecture : il ne revient pas
  const late = t.refresh(t.status().lists[0].id);
  t.remove(t.status().lists[0].id);
  await late.catch(() => {});
  assert.deepStrictEqual(t.status().lists, []);

  // un fichier illisible n'est pas écrasé par un nouvel enregistrement
  fs.writeFileSync(file, '{coupé');
  n = st.seen.length;
  const bad = open();
  assert.strictEqual(bad.status().stopped.code, 'file');
  await assert.rejects(bad.add(URL_OK, { click: true }), code('file'));
  assert.strictEqual(st.seen.length, n);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), '{coupé');
  // tout débrancher : le seul chemin vers une autre installation, au geste de l'utilisateur
  assert.strictEqual(bad.forget().stopped, null);
  assert.strictEqual(fs.existsSync(file), false);
  await bad.add(URL_OK);
  assert.strictEqual(st.installs.size, 2);

  // ---- jamais une écriture : ni en route, ni dans le code ; hôte fixe ----
  assert(st.seen.every((s) => (s.method === 'GET' && s.path === '/v1/user/42/registry') || (s.method === 'POST' && s.path === '/v1/session-registry-installation')));
  const src = fs.readFileSync(path.join(repo, 'lib/tricount.js'), 'utf8');
  assert(!/'(PUT|DELETE|PATCH)'|registry-synchronization['"`]|registry-entry['"`]|console\./.test(src));
  assert.throws(() => new Tricount({ dir, base: 'https://evil.test' }), /adresse/i);
  assert.strictEqual(new Tricount({ dir: path.join(scratch, 'defaut') }).base, 'https://api.tricount.bunq.com');
  server.close();
  console.log('TRICOUNT OK');
})().catch((e) => { console.error(e); process.exit(1); });
