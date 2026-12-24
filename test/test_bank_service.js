// Le service cortex-banque en entier (scripts/vm/banque/) : préparer, relier, lire, renouveler, verrouiller, retirer,
// et sa socket, contre un faux Enable Banking (test/fakes/enable-banking.js). Données inventées, jamais la vraie banque.
'use strict';
const assert = require('assert');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawnSync } = require('child_process');
const [repo, scratch] = require('./env').args;
const dir = path.join(repo, 'scripts', 'vm', 'banque');
const { Banque } = require(path.join(dir, 'banque'));
const { listen } = require(path.join(dir, 'service'));
const { Bank } = require(path.join(repo, 'lib', 'bank'));
const { startEnableBanking, APPLICATION, tx } = require('./fakes/enable-banking');
const { pipe } = require('./fakes/banque');

const PASS = 'un mot de passe inventé';
const RETURN = 'https://serveur.exemple.ts.net/banque/retour';
const DAY = 864e5;
const day = (t) => new Date(t).toISOString().slice(0, 10);
const refuses = async (p, code) => {
  let err = null;
  try { await p; } catch (e) { err = e; }
  assert(err, 'aurait dû être refusé : ' + code);
  assert.strictEqual(err.code, code, err.stack);
};
let folder = 0;
const home = () => { const d = path.join(scratch, 'service' + ++folder); fs.mkdirSync(d, { recursive: true }); return d; };

(async () => {
  const eb = await startEnableBanking();
  eb.st.redirects = [RETURN];
  let clock = Date.parse('2026-03-10T09:00:00Z');
  const now = () => clock;
  const at = home();
  const make = () => new Banque({ dir: at, redirect: RETURN, net: eb.net, now });
  let b = make();
  const ask = (order, args = {}) => b.order({ order, ...args });

  // ---------- rien de préparé ----------
  assert.deepStrictEqual(await ask('status'), { state: 'new' });
  await refuses(ask('link', { application: APPLICATION, password: PASS }), 'new');
  await refuses(ask('read'), 'new');
  await refuses(ask('pay'), 'order');
  await refuses(ask('constructor'), 'order');
  await refuses(ask('prepare'), 'password');

  // ---------- préparer : le certificat, jamais la clé ----------
  const { certificate, ...rest } = await ask('prepare', { password: PASS });
  assert.deepStrictEqual(rest, {});
  assert.match(certificate, /^-----BEGIN CERTIFICATE-----/);
  eb.trust(certificate);
  assert.strictEqual((await ask('prepare')).certificate, certificate, 'redonné, jamais refait');
  assert.strictEqual((await ask('status')).state, 'unlinked');
  await refuses(ask('read'), 'unlinked');

  // ---------- relier ----------
  await refuses(ask('link'), 'application');
  await refuses(ask('link', { application: 'pas un identifiant' }), 'application');
  eb.st.redirects = ['https://ailleurs.exemple/retour'];
  await refuses(ask('link', { application: APPLICATION, password: PASS }), 'refused');
  eb.st.redirects = [RETURN];
  eb.st.environment = 'SANDBOX';
  await refuses(ask('link', { application: APPLICATION, password: PASS }), 'refused');
  eb.st.environment = 'PRODUCTION';
  for (const url of ['http://tilisy.enablebanking.com/x', 'https://enablebanking.com.evil.example/x', 'https://evil.example/enablebanking.com', 'javascript:alert(1)', 'https://u:p@tilisy.enablebanking.com/x']) {
    eb.st.authUrl = url;
    await refuses(ask('link', { application: APPLICATION, password: PASS }), 'format');
  }
  eb.st.authUrl = null;
  const link = await ask('link', { application: APPLICATION, password: PASS });
  assert.deepStrictEqual(Object.keys(link).sort(), ['expiresAt', 'state', 'url']);
  assert(link.state.length >= 43);
  const asked = eb.st.auths.at(-1);
  assert.strictEqual(asked.redirect_url, RETURN);
  assert.strictEqual(asked.state, link.state);
  assert.deepStrictEqual({ ...asked.access, valid_until: 0 }, { valid_until: 0, transactions: true, balances: false }, 'les opérations seulement');
  assert(Date.parse(asked.access.valid_until) <= clock + 180 * DAY);

  // ---------- le retour : state faux, vieux, déjà servi ----------
  const code = eb.agree();
  await refuses(ask('finish', { state: 'x'.repeat(link.state.length), code }), 'state');
  await refuses(ask('finish', { state: '', code }), 'state');
  await refuses(ask('finish', { code }), 'state');
  eb.st.transactions = [
    tx('T3', '2026-03-09', 'ACHAT CB LIBRAIRIE EXEMPLE 07.03.26', -23.9), tx('T2', '2026-03-05', 'VIREMENT DE PERSONNE INVENTEE', 50),
    tx('T1', '2026-01-02', 'ACHAT CB CINEMA IMAGINAIRE 30.12.25', -11), tx('P1', '2026-03-10', 'ACHAT CB PAS ENCORE PASSE', -5, { status: 'PDNG' }),
  ];
  eb.st.pageSize = 2; // en plusieurs pages
  await ask('finish', { state: link.state, code });
  await refuses(ask('finish', { state: link.state, code }), 'state');
  await b.idle();
  let st = await ask('status');
  assert.strictEqual(st.state, 'ok');
  assert.strictEqual(st.until, Date.parse(asked.access.valid_until));
  assert.strictEqual(st.lastRead, clock);
  assert.strictEqual(st.error, null);
  assert.strictEqual(st.count, 3, "la première lecture suit l'accord, sans l'opération en attente");
  assert.strictEqual(st.readsLeft, 3);
  const { operations, waiting } = await ask('read');
  assert.deepStrictEqual(waiting, [{ label: 'ACHAT CB PAS ENCORE PASSE', amount: -5, on: '2026-03-10' }], 'en cours : à part');
  assert(!operations.some((o) => /PAS ENCORE/.test(o.label)));
  assert.deepStrictEqual(operations[0], { ref: 'T3', label: 'ACHAT CB LIBRAIRIE EXEMPLE 07.03.26', amount: -23.9, bookedOn: '2026-03-09', paidOn: '2026-03-07' });

  // ---------- rien de secret ne sort, ni sur la socket, ni sur le disque ----------
  const session = [...eb.st.sessions.keys()][0];
  const secrets = [session, eb.st.accounts[0].uid, 'FR76000', 'TITULAIRE', 'PRIVATE', b.vault.content.key.slice(60, 120)];
  const said = JSON.stringify([st, operations, link, await ask('prepare')]);
  const disk = fs.readFileSync(path.join(at, 'coffre.json'), 'utf8');
  for (const s of secrets) { assert(!said.includes(s), s); assert(!disk.includes(s), s); }
  for (const s of ['FR76000', 'TITULAIRE']) assert(!JSON.stringify(b.vault.content).includes(s), 'IBAN et nom : pas gardés, même chiffrés');
  assert(!disk.includes('LIBRAIRIE') && !disk.includes('PAS ENCORE') && !disk.includes(APPLICATION));

  // ---------- trois lectures par jour, matin, midi et soir, avec recouvrement ; au clic aussi, 4 en 24 h ----------
  const reads = () => eb.calls.filter((c) => /transactions$/.test(c.path) && !c.query.continuation_key).length;
  let n = reads();
  await b.tick();
  assert.strictEqual(reads(), n, 'vient d\'être lue');
  clock += DAY;
  eb.st.transactions.unshift(tx('T4', '2026-03-10', 'ACHAT CB PAS ENCORE PASSE 09.03.26', -5.4));
  eb.st.transactions = eb.st.transactions.filter((t) => t.entry_reference !== 'P1'); // passée, sous une autre référence, un autre montant
  await b.tick();
  assert.strictEqual(reads(), ++n);
  const from = eb.calls.filter((c) => /transactions$/.test(c.path)).at(-1).query.date_from;
  assert.strictEqual(from, day(clock - DAY - 10 * DAY), 'dix jours de recouvrement avant la dernière lecture');
  assert.strictEqual((await ask('status')).count, 4);
  assert.deepStrictEqual((await ask('read')).waiting, [], 'la liste d\'attente est remplacée en entier');
  await b.tick();
  assert.strictEqual(reads(), n);
  for (let i = 0; i < 3; i++) { clock += 60e3; await ask('read', { fresh: true }); }
  assert.strictEqual((await ask('status')).readsLeft, 0);
  await refuses(ask('read', { fresh: true }), 'limit');
  assert.strictEqual(reads(), n + 3, 'la cinquième ne part pas');
  assert.strictEqual((await ask('read')).operations.length, 4, 'ce qui est gardé se lit toujours');

  // ---------- une semaine sans y toucher : matin, midi et soir, et toujours une lecture pour son clic ----------
  {
    const at0 = clock;
    const before = b.vault.content;
    b.vault.save = (c) => { b.vault.content = c; }; // des centaines d'enregistrements de suite : pas sur le disque
    const hours = [];
    const most = (list) => Math.max(...list.map((t) => list.filter((x) => x > t - DAY && x <= t).length));
    clock = Date.parse('2026-03-14T00:00:00');
    const auto = [];
    for (const end = clock + 7 * DAY; clock < end; clock += 10 * 60e3) {
      const had = reads();
      await b.tick();
      if (reads() > had) { auto.push(clock); hours.push(new Date(clock).getHours()); }
      const { readsLeft, lastRead } = await ask('status');
      assert(readsLeft >= 1 || clock - lastRead < 40 * 60e3, 'il reste une lecture pour lui, sauf si le compte vient d\'être lu');
    }
    // la première, en retard, à minuit : celle du soir saute une fois, puis tout revient à l'heure
    assert.strictEqual(hours.join(' '), '0 6 13' + ' 6 13 19'.repeat(6));
    assert(most(auto) <= 4);
    // il clique le matin : midi et soir se font quand même, et jamais plus de quatre en 24 heures
    const all = [...auto.slice(-3)];
    let clicks = 0;
    for (const end = clock + 5 * DAY; clock < end; clock += 10 * 60e3) {
      const had = reads();
      await b.tick();
      if (reads() > had) all.push(clock);
      if (new Date(clock).getHours() === 10 && new Date(clock).getMinutes() === 0) {
        const { readsLeft } = await ask('status');
        if (readsLeft) { await ask('read', { fresh: true }); all.push(clock); clicks++; }
      }
    }
    assert(clicks >= 4, `${clicks} clics acceptés`);
    assert(most(all) <= 4, 'la règle européenne, clics compris');
    assert(all.length - 3 >= 5 * 3, `${all.length - 3} lectures en cinq jours`);
    clock = at0;
    delete b.vault.save;
    b.vault.save(before);
  }

  // ---------- une lecture en échec : dite, sans rien perdre, réessayée 6 heures plus tard ----------
  clock += 2 * DAY;
  eb.st.transactions.unshift(tx('P2', day(clock), 'ACHAT CB BIENTOT PASSE', -8, { status: 'HOLD' }));
  await b.tick();
  assert.strictEqual((await ask('read')).waiting.length, 1);
  clock += DAY;
  eb.st.fail = (c) => (/transactions$/.test(c.path) ? [400, 'ASPSP_ERROR'] : null);
  await b.tick();
  assert.strictEqual((await ask('read')).waiting.length, 1, 'une lecture ratée ne change rien');
  st = await ask('status');
  assert.strictEqual(st.error.code, 'bank');
  assert.strictEqual(st.error.at, clock);
  assert.strictEqual(st.count, 4);
  n = reads();
  clock += 5 * 3600e3;
  await b.tick();
  assert.strictEqual(reads(), n);
  eb.st.fail = null;
  clock += 3600e3 + 1;
  await b.tick();
  assert.strictEqual((await ask('status')).error, null);
  // une page illisible au milieu : rien d'à moitié enregistré
  clock += DAY;
  const last = (await ask('status')).lastRead;
  eb.st.fail = (c) => (c.query.continuation_key ? [500, 'X'] : null);
  await refuses(ask('read', { fresh: true }), 'service');
  assert.strictEqual((await ask('status')).lastRead, last);
  eb.st.fail = null;

  // ---------- redémarrage : verrouillée, muette, jusqu'au mot de passe ----------
  b.stop();
  b = make();
  assert.deepStrictEqual(await ask('status'), { state: 'locked' }, 'rien d\'autre');
  n = eb.calls.length;
  await b.tick();
  for (const [o, a] of [['read', {}], ['read', { fresh: true }], ['prepare', { password: PASS }], ['link', { application: APPLICATION, password: PASS }], ['finish', { state: 'x', code: 'y' }], ['remove', {}]]) await refuses(ask(o, a), 'locked');
  assert.strictEqual(eb.calls.length, n);
  for (let i = 0; i < 5; i++) await refuses(ask('unlock', { password: 'mauvais mot de passe ' + i }), 'password');
  await refuses(ask('unlock', { password: PASS }), 'busy');
  clock += 61e3;
  assert.strictEqual((await ask('unlock', { password: PASS })).state, 'ok');
  // mot de passe Cortex changé : l'ancien et le nouveau, une fois ; déjà ouverte ou non
  await refuses(ask('unlock', { password: 'le nouveau mot de passe', old: 'pas le bon ancien' }), 'password');
  await ask('unlock', { password: 'le nouveau mot de passe', old: PASS });
  b.stop();
  b = make();
  await refuses(ask('unlock', { password: PASS }), 'password');
  await ask('unlock', { password: 'le nouveau mot de passe' });
  await b.idle();

  // ---------- la fin de l'accord : 14 jours avant, puis après ----------
  const { until } = await ask('status');
  clock = until - 14 * DAY - 1000;
  assert.strictEqual((await ask('status')).state, 'ok');
  clock = until - 14 * DAY + 1000;
  assert.strictEqual((await ask('status')).state, 'renew');
  // renouveler sans retirer : le nouvel accord remplace l'ancien, qui est terminé chez Enable Banking
  const again = await ask('link'); // l'identifiant de l'application est déjà connu
  assert.strictEqual((await ask('status')).state, 'renew', 'l\'ancien sert tant que le nouveau n\'est pas donné');
  await ask('finish', { state: again.state, code: eb.agree() });
  await b.idle();
  assert.strictEqual((await ask('status')).state, 'ok');
  assert.strictEqual(eb.st.sessions.size, 1);
  assert(!eb.st.sessions.has(session), "l'ancien accord est terminé");
  assert((await ask('read')).operations.some((o) => o.ref === 'T4'), 'même compte : ce qui est lu reste');
  const NOW = 'le nouveau mot de passe';
  // changer d'application demande le mot de passe, et n'est gardé qu'une fois l'accord donné : un Cortex piraté ne fait
  // pas relier la banque à la sienne
  {
    const HIS = '11111111-2222-4333-8444-555555555555';
    const asked = eb.calls.length;
    await refuses(ask('link', { application: HIS }), 'password');
    await refuses(ask('link', { application: HIS, password: 'pas le bon mot de passe' }), 'password');
    assert.strictEqual(eb.calls.length, asked, 'rien ne part');
    await ask('link', { application: HIS, password: NOW });
    assert.strictEqual(b.vault.content.application, APPLICATION);
  }
  // une autre application : l'accord en cours est lu, puis terminé, avec celle qui l'a donné
  {
    const OTHER = '99999999-8888-4777-8666-555555555555';
    const kid = (c) => JSON.parse(Buffer.from(c.headers.authorization.slice(7).split('.')[0], 'base64url')).kid;
    const moved = await ask('link', { application: OTHER, password: NOW });
    clock += DAY;
    await b.tick();
    assert.strictEqual(kid(eb.calls.filter((c) => /transactions$/.test(c.path)).at(-1)), APPLICATION);
    clock -= DAY;
    const asked = await ask('link', { application: OTHER, password: NOW });
    await refuses(ask('finish', { state: moved.state, code: 'x' }), 'state');
    await ask('finish', { state: (await ask('link', { application: OTHER, password: NOW })).state, code: eb.agree() });
    await b.idle();
    assert(asked.url);
    assert.strictEqual(kid(eb.calls.filter((c) => c.method === 'DELETE').at(-1)), APPLICATION);
    assert.strictEqual(kid(eb.calls.filter((c) => c.path === '/sessions').at(-1)), OTHER);
    assert.strictEqual(eb.st.sessions.size, 1);
  }
  // refus ou annulation chez la banque
  const no = await ask('link');
  await refuses(ask('finish', { state: no.state, error: 'access_denied' }), 'cancelled');
  await refuses(ask('finish', { state: no.state, code: 'x' }), 'state');
  assert.strictEqual((await ask('status')).state, 'ok', "l'accord d'avant reste");
  // trop tard
  const late = await ask('link');
  clock += 15 * 60e3 + 1;
  await refuses(ask('finish', { state: late.state, code: eb.agree() }), 'state');
  // révoqué ailleurs : dit, plus d'appel automatique
  eb.st.sessions.clear();
  clock += DAY;
  await b.tick();
  st = await ask('status');
  assert.strictEqual(st.state, 'expired');
  n = eb.calls.length;
  clock += 3 * DAY;
  await b.tick();
  await refuses(ask('read', { fresh: true }), 'unlinked');
  assert.strictEqual(eb.calls.length, n);
  assert((await ask('read')).operations.length > 0, 'ce qui est déjà lu reste lisible');

  // ---------- un autre compte : les opérations de l'ancien s'effacent ; pas de compte courant : accord rendu ----------
  eb.st.accounts = [{ uid: '11111111-2222-4333-8444-555555555555', cash_account_type: 'SVGS', currency: 'EUR' }];
  let l = await ask('link');
  await refuses(ask('finish', { state: l.state, code: eb.agree() }), 'account');
  assert.strictEqual(eb.st.sessions.size, 0, 'un accord inutile est terminé aussitôt');
  const current = (uid, h) => ({ uid, cash_account_type: 'CACC', currency: 'EUR', identification_hash: h });
  eb.st.accounts = [current('11111111-2222-4333-8444-555555555555', 'a'), current('11111111-2222-4333-8444-666666666666', 'b')];
  l = await ask('link');
  await refuses(ask('finish', { state: l.state, code: eb.agree() }), 'account');
  eb.st.accounts = [current('11111111-2222-4333-8444-777777777777', 'un-autre'), { uid: '11111111-2222-4333-8444-888888888888', cash_account_type: 'SVGS', currency: 'EUR' }];
  eb.st.transactions = [tx('A1', day(clock - DAY), 'ACHAT CB AUTRE COMPTE', -1)];
  l = await ask('link');
  await ask('finish', { state: l.state, code: eb.agree() });
  await b.idle();
  assert.deepStrictEqual((await ask('read')).operations.map((o) => o.ref), ['A1']);
  assert.deepStrictEqual((await ask('read')).waiting, []);
  // un coffre d'avant cette version n'a ni liste d'attente ni compte des lectures seules
  { const old = { ...b.vault.content }; delete old.waiting; delete old.alone; b.vault.save(old); }
  assert.deepStrictEqual((await ask('read')).waiting, []);
  assert.strictEqual((await ask('status')).state, 'ok');
  b._save({ waiting: [{ label: 'ACHAT CB EN COURS', amount: -1, on: null }] });

  // ---------- retirer ----------
  eb.st.fail = (c) => (c.method === 'DELETE' ? [500, 'X'] : null);
  await refuses(ask('remove'), 'service');
  assert.strictEqual((await ask('status')).state, 'ok', "pas terminé là-bas : rien d'effacé ici");
  eb.st.fail = null;
  assert.deepStrictEqual(await ask('remove'), { state: 'unlinked', closed: true });
  assert.strictEqual(eb.st.sessions.size, 0);
  assert.deepStrictEqual(b.vault.content.operations, []);
  assert.deepStrictEqual(b.vault.content.waiting, []);
  assert.strictEqual((await ask('prepare')).certificate, certificate, 'la clé reste, pour relier de nouveau');
  assert.deepStrictEqual(await ask('remove', { all: true }), { state: 'new', closed: true });
  assert.deepStrictEqual(fs.readdirSync(at), []);
  // mot de passe oublié : tout effacer sans l'ouvrir, et le dire
  await ask('prepare', { password: PASS });
  b.stop();
  b = make();
  await refuses(ask('remove', { all: true }), 'locked');
  assert.deepStrictEqual(await ask('remove', { all: true, force: true }), { state: 'new', closed: false });

  // ---------- la socket : lib/bank.js contre le vrai service ----------
  const where = pipe(scratch, 'service');
  await refuses(new Bank({ socket: where }).operations(), 'absent');
  const server = await listen(b, where);
  const bank = new Bank({ socket: where });
  assert.deepStrictEqual(await bank.status(), { installed: true, state: 'new' });
  eb.trust((await bank.prepare(PASS)).certificate);
  const bl = await bank.link(APPLICATION, PASS);
  await bank.finish({ state: bl.state, code: eb.agree() });
  await b.idle();
  assert.deepStrictEqual((await bank.operations()).map((o) => o.ref), ['A1']);
  assert.strictEqual((await bank.refresh()).count, 1);
  await refuses(bank.ask('key'), 'order');
  // ce qui n'est pas une demande : refusé, sans rien dire d'intérieur ; le service continue
  const raw = (text) => new Promise((ok) => { let s = ''; const c = net.connect(where, () => c.write(text)); c.on('data', (d) => { s += d; }); c.on('close', () => ok(s)); c.on('error', () => {}); });
  for (const t of ['pas du json\n', '[]\n', 'null\n', '{"order":{}}\n', '{"order":"__proto__"}\n']) { const j = JSON.parse(await raw(t)); assert.strictEqual(j.ok, false); assert.strictEqual(j.error.code, 'order'); }
  assert.strictEqual(await raw('x'.repeat(200000)), '', 'trop long : coupé');
  // seize clients qui gardent la ligne après la réponse ne ferment pas la porte aux suivants
  const held = await Promise.all(Array.from({ length: 16 }, () => new Promise((ok) => { const c = net.connect({ path: where, allowHalfOpen: true }, () => c.write('{"order":"status"}\n')); c.on('data', () => ok(c)); c.on('error', () => {}); })));
  await new Promise((r) => setTimeout(r, 1500));
  assert.strictEqual((await bank.status()).state, 'ok');
  held.forEach((c) => c.destroy());
  b.vault.save = () => { throw new Error('SECRET dans une erreur interne'); };
  const inside = await bank.refresh().catch((e) => e);
  assert.strictEqual(inside.code, 'failed');
  assert(!/SECRET/.test(inside.message));
  assert.strictEqual((await bank.status()).installed, true);
  b.stop();
  await new Promise((r) => server.close(r));
  await eb.close();

  // ---------- une réponse sans fin : la lecture s'arrête, en temps et en nombre ----------
  {
    let t = Date.parse('2026-05-01T09:00:00Z');
    const slow = new Banque({ dir: home(), redirect: RETURN, now: () => t });
    await slow.prepare({ password: PASS });
    slow._save({ application: APPLICATION, agreement: { session: APPLICATION, application: APPLICATION, account: APPLICATION, hash: null, until: t + 90 * DAY, ended: false } });
    let pages = 0;
    slow._api = () => async () => { pages++; t += 60e3; return { transactions: [{ ...tx('R' + pages, '2026-04-20', 'ACHAT', -1), gros: 'x'.repeat(1e6) }], continuation_key: 'suite' }; };
    await refuses(slow.order({ order: 'read', fresh: true }), 'timeout');
    assert(pages <= 6, `${pages} pages d'une minute`);
    assert.deepStrictEqual(slow.vault.content.operations, []);
    slow.stop();
  }

  // ---------- tout effacer marche aussi avec un coffre abîmé sur le disque, ou un disque plein ----------
  {
    const h = home();
    const w = new Banque({ dir: h, redirect: RETURN });
    await w.prepare({ password: PASS });
    fs.writeFileSync(path.join(h, 'coffre.json'), 'abîmé');
    assert.deepStrictEqual(await w.order({ order: 'remove', all: true }), { state: 'new', closed: true });
    assert.deepStrictEqual(fs.readdirSync(h), []);
    await w.prepare({ password: PASS });
    w.vault.save = () => { throw Object.assign(new Error('plein'), { code: 'ENOSPC' }); };
    assert.strictEqual((await w.order({ order: 'remove', all: true })).state, 'new');
    assert.deepStrictEqual(fs.readdirSync(h), []);
  }

  // ---------- le programme : seul dans son dossier, refuse un Node affaibli ----------
  const run = (env, args = []) => spawnSync(process.execPath, [...args, path.join(dir, 'service.js')], { encoding: 'utf8', timeout: 20000, env: { SystemRoot: process.env.SystemRoot, ...env } });
  for (const [env, args] of [[{ NODE_TLS_REJECT_UNAUTHORIZED: '0' }], [{ NODE_EXTRA_CA_CERTS: '/tmp/x.pem' }], [{ NODE_OPTIONS: '--no-warnings' }], [{}, ['--no-warnings']]]) {
    const r = run(env, args);
    assert.strictEqual(r.status, 78, r.stderr);
    assert.match(r.stderr, /refuse de démarrer/);
  }
  const bad = run({ CORTEX_BANQUE_RETOUR: 'http://serveur.exemple/banque/retour', STATE_DIRECTORY: home() });
  assert.strictEqual(bad.status, 78);
  for (const f of fs.readdirSync(dir)) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const [, m] of text.matchAll(/require\('([^']+)'\)/g)) assert(m.startsWith('./') ? fs.existsSync(path.join(dir, m + '.js')) : require('module').builtinModules.includes(m), `${f} : ${m} (le service est installé seul, sans node_modules)`);
    assert(!/child_process|eval\(|new Function/.test(text), f);
    if (f !== 'service.js') assert(!/process\.env|console\./.test(text), f + ' : ni réglage caché, ni journal');
  }
  console.log('bank_service (accord, lecture, verrou, retrait, socket) OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
