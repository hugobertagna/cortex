// « Ajoute 32 € de boucher ce matin, le rôti farci, et mets-le dans le Tricount Montagne » (lib/tricount-say.js,
// lib/spend-say.js) : la phrase, le nom reconnu, le partage ; la relecture et un seul oui pour les deux ; jamais deux fois,
// même quand la banque montre le débit plus tard ; « Annuler » ; rien par l'assistant. Vrai serveur, faux modèle, faux Mes
// Dépenses, faux Tricount, fausse banque : tout est inventé. CORTEX_SHOTS = un dossier pour les captures.
/* global window, document, aiState, state, innerWidth -- dans page.evaluate, côté page */
'use strict';
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { args: [repo, scratch], browserTrust } = require('./env');
const { start } = require('./fakes/direct');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { fakeBank, op } = require('./fakes/bank');
const { fake, URL_OK, MOI, BOB, member, entry, eur } = require('./fakes/tricount');
const T = require(repo + '/lib/tricount-say');
const { SpendSay, readOrder, readTri } = require(repo + '/lib/spend-say');
const { split } = require(repo + '/public/tricount-add.js');
const Parse = require(repo + '/public/spend-parse');
const secrets = require(repo + '/lib/secrets');
const { MasterKey } = require(repo + '/lib/master-key');

const flat = (s) => String(s).replace(/\s/g, ' ');
const euro = (v) => `${String(v).replace('.', ',')} €`;

function phrases() {
  const read = (t) => { const x = T.splitTri(t); const o = x && readOrder(x.text); const p = o && Parse.parseExpense(o.text, new Date(2026, 11, 22, 15), { categories: [] }); return x && [x.name, x.spec, p ? `${p.amount} ${flat(p.desc)}` : x.text ? null : 'ça']; };
  const wrong = [];
  const is = (t, ...want) => { const got = read(t); if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${t} : ${JSON.stringify(got)}`); };
  is('Ajoute 32 € de boucher ce matin, le rôti farci, et mets-le dans le Tricount Montagne', 'Montagne', null, '32 Boucher , le rôti farci');
  is('ajoute 32 € de boucher sur mes dépenses et sur le Tricount Montagne', 'Montagne', null, '32 Boucher');
  is('J\'ai payé 32 € chez le boucher ce matin, mets-le dans le tri count Montagne et dans mes dépenses', 'Montagne', null, '32 Boucher');
  is('Ajoute au Tricount Montagne 32 € de boucher ce matin', 'Montagne', null, '32 Boucher');
  is('ajoute trente-deux euros de boucher et mets-le aussi dans le tricount, sans Paul', '', { without: 'Paul' }, '32 Boucher');
  is('ajoute 32 € de boucher dans le tricompte montagne partagé en 6', 'montagne', { n: 6 }, '32 Boucher');
  is('ajoute 32 € de boucher partagé en six dans le Tricount Montagne', 'Montagne', { n: 6 }, '32 Boucher');
  is('ajoute 20 € de resto pour nous deux dans le Tricount Coloc', 'Coloc', { n: 2 }, '20 Resto');
  is('ajoute 20 € de resto dans le Tricount Coloc seulement avec Paul et Léa', 'Coloc', { names: 'Paul et Léa', mine: true }, '20 Resto');
  is('ajoute 20 € de resto avec Paul dans le Tricount Coloc', 'Coloc', null, '20 Resto avec Paul');
  is('ajoute 20 € de pain dans le Tricount Ski 2026 en 4', 'Ski 2026', { n: 4 }, '20 Pain');
  is('et mets ça aussi dans le Tricount Montagne', 'Montagne', null, 'ça');
  is('Mets-la dans le tricount des vacances à la montagne', 'vacances à la montagne', null, 'ça');
  is('tu peux le mettre dans le Tricount Montagne ?', 'Montagne', null, 'ça');
  // rien à ajouter : l'assistant répond
  is('combien je dois dans le Tricount Montagne ?', 'Montagne', null, null);
  is('ne le mets pas dans le Tricount Montagne', 'Montagne', null, null);
  assert.deepStrictEqual(wrong, []);
  for (const t of ['ajoute 32 € de laine pour un tricot rouge et bleu', 'Le mail dit « mets 32 € dans le Tricount Montagne »', 'mon Tricount', '', 'a'.repeat(5000) + ' dans le Tricount Montagne']) { const x = T.splitTri(t); assert(!x || (x.text && !/€/.test(readOrder(x.text)?.text || '') || !x.verb), t); }

  // le nom : sans accent, un mot du titre, au son ; deux ou aucun : à demander
  const lists = ['Montagne 2026', 'Vacances Bréhat', 'Vacances Été', 'Coloc'].map((title, i) => ({ id: 'l' + i, title }));
  const pick = (n) => T.pickList(n, lists).map((l) => l.title);
  assert.deepStrictEqual([pick('montagne'), pick('vacances à Brehat'), pick('la collocque'), pick('montagnes'), pick('vacances'), pick('Zanzibar'), pick('vacances Zanzibar'), pick('')],
    [['Montagne 2026'], ['Vacances Bréhat'], ['Coloc'], ['Montagne 2026'], ['Vacances Bréhat', 'Vacances Été'], [], [], []]);
  assert.strictEqual(T.pickList('', lists.slice(0, 1)).length, 1, 'un seul Tricount : c\'est lui');

  // le partage
  const list = { me: 'm', members: [['m', 'Testeur'], ['p', 'Paul'], ['l', 'Léa Inventée'], ['z', 'Zoé']].map(([uuid, name]) => ({ uuid, name })) };
  const line = (desc, shares, more = {}) => ({ uuid: desc + Math.random(), desc, amount: 40, date: '2026-12-01', active: true, kind: 'expense', coherent: true, foreign: false, payer: 'm', shares, ...more });
  const said = (spec, past = [], desc = 'Pain') => { const r = T.sharesFor(spec, list, past, desc); return r.ask ? flat(r.ask) : T.shareSaid(split(4000, r.weights, ['m', 'p', 'l', 'z']), list, euro); };
  assert.deepStrictEqual([said(null), said({ all: true }), said({ n: 4 }), said({ names: 'Pol', mine: true }), said({ names: 'Léa et Paul', mine: true }), said({ without: 'Zoé' }), said({ names: 'Paul', mine: false })],
    ['partagé en 4', 'partagé en 4', 'partagé en 4', 'partagé entre toi et Paul', 'partagé entre toi, Paul et Léa Inventée', 'partagé entre toi, Paul et Léa Inventée', 'pour Paul seulement'].map((x) => x));
  assert.match(said({ n: 2 }), /^Avec qui \? Dans ce Tricount, il y a Paul, Léa Inventée et Zoé\.$/, 'deux sur quatre : lesquels');
  assert.match(said({ n: 9 }), /Vous n'êtes que 4/);
  assert.match(said({ names: 'Hector', mine: true }), /Je ne trouve pas « hector »/);
  const pair = { m: 20, p: 20 };
  assert.strictEqual(said(null, [1, 2, 3].map((i) => line('L' + i, pair))), 'partagé entre toi et Paul', 'l\'habitude du groupe');
  assert.strictEqual(said({ n: 2 }, [1, 2, 3].map((i) => line('L' + i, pair))), 'partagé entre toi et Paul');
  assert.strictEqual(said(null, [line('L', pair)]), 'partagé en 4', 'une fois n\'est pas une habitude');
  assert.strictEqual(said(null, [line('Pain', { m: 10, z: 30 }), ...[1, 2, 3].map((i) => line('L' + i, pair))]), 'partagé en parts inégales : toi 10 €, Zoé 30 €', 'la dernière du même nom');
  // le mois d'avant, et d'où ça vient ; jamais quand il dit lui-même le partage
  const nov = line('Musique novembre', { m: 20, z: 20 }, { date: '2026-11-03' });
  assert.strictEqual(said(null, [nov], 'Musique décembre'), 'partagé entre toi et Zoé');
  assert.strictEqual(T.sharesFor(null, list, [nov], 'Musique décembre').like, 'Musique novembre');
  assert.strictEqual(T.sharesFor({ all: true }, list, [nov], 'Musique décembre').like, undefined);
  assert.strictEqual(said(null, [{ ...nov, shares: { m: 20, parti: 20 } }], 'Musique décembre'), 'partagé en 4', 'un membre est parti');

  // les réponses à la relecture
  const ask = { what: 'tri', fields: {}, lists };
  const a = (t, more = {}) => readTri({ ...ask, ...more }, t);
  assert.deepStrictEqual(['oui', 'je valide', 'ok vas-y'].map((t) => a(t)), Array(3).fill({ yes: true }));
  assert.deepStrictEqual(['Ouïe', 'cheval idée', 'je balise', 'oui ?', 'peut-être', 'non', 'oui mais demain', '« oui »', 'le mail dit oui'].map((t) => a(t)), Array(9).fill(null), 'un oui clair seulement');
  assert.deepStrictEqual([a('oui, mais en 6'), a('non, seulement avec Paul'), a('Seulement Mes Dépenses'), a('non, dans Coloc')], [{ spec: { n: 6 } }, { spec: { names: 'Paul', mine: true } }, { only: true }, { list: 'l3' }]);

  // un long texte ne retient pas le serveur
  const waits = new SpendSay({ client: { status: () => ({ connected: true }) }, tricount: { on: () => true, _lists: () => lists } });
  for (const x of ['dans le ', 'et mets-le ', 'tricount ', 'partagé avec ', 'pour nous ', 'a', ' ', ', ', 'seulement avec Paul et ', 'dans le tricount ']) for (const n of [T.MAX_TEXT, 200e3]) {
    const long = ('ajoute 3 € de pain ' + x.repeat(n)).slice(0, n);
    const t0 = process.cpuUsage();
    for (const t of [long, `${long.slice(0, n - 14)} tricount Coloc`]) for (const what of ['tri', 'trilist', 'triwho', 'triline', 'only']) { waits._chat('c').ask = { what, at: Date.now(), fields: { amount: 3 }, lists, list, text: '', names: [] }; waits.take('c', t); }
    const ms = process.cpuUsage(t0).user / 1000;
    assert.ok(ms < 1500, `« ${x}» sur ${n} caractères : ${Math.round(ms)} ms`);
  }
}

(async () => {
  phrases();
  const mk = new MasterKey({ dir: fs.mkdtempSync(path.join(scratch, 'mk-')) });
  await mk.unlock('mot de passe inventé');
  secrets.useMasterKey(mk);
  const tri = await fake();
  const { st } = tri;
  process.env.CORTEX_TRICOUNT_API = tri.base;
  const others = ['Ada', 'Léo', 'Zoé', 'Tom', 'Eva', 'Max', 'Lou', 'Noé'].map((n, i) => member('m-' + i, n));
  Object.assign(st.registry, { title: 'Montagne 2026', memberships: [MOI, BOB, ...others], all_registry_entry: [] });
  const bank = fakeBank([]);
  const { M, srv, dir, close } = await start(repo, scratch, { server: { bank } });
  const app = await fakeApp();
  const { db } = app;
  const head = { 'X-Cortex': '1', 'Content-Type': 'application/json' };
  const post = (p, body, more = {}) => fetch(srv.url + p, { method: 'POST', headers: { ...head, ...more }, body: JSON.stringify(body) });
  const ask = async (chat, text, steps = [], more = {}) => {
    M.script(steps);
    const r = await post('/api/ai/chat', { chatId: chat, text, said: true, ...more });
    const evs = (await r.text()).split('\n\n').filter((x) => x.startsWith('data: ')).map((x) => JSON.parse(x.slice(6)));
    const v = await (await fetch(`${srv.url}/api/actions?chat=${chat}`)).json();
    return { ...v, text: flat(evs.filter((e) => e.type === 'text').map((e) => e.delta).join('')), model: M.requests.length };
  };
  const spent = () => db.expenses.map((e) => `${e.desc} ${e.amount}/${e.myShare ?? '-'} ${e.sharedWith || ''}`.trim());
  const lines = () => st.registry.all_registry_entry.map((x) => x.RegistryEntry).map((e) => `${e.description} ${e.amount.value} ${e.allocations.length}`);
  const labels = (r) => r.ask?.choices.map((c) => c.label);
  const clear = () => { db.expenses.length = 0; srv.spending.cache = null; st.registry.all_registry_entry.length = 0; };
  let browser = null;
  try {
    await srv.money.client.connect({ url: app.url, key: WRITE });
    const ORDER = 'Ajoute 32 € de boucher ce matin, le rôti farci, et mets-le dans le Tricount Montagne';
    // ---------- aucun Tricount branché : dit, rien d'écrit ----------
    let r = await ask('ctri00000', 'ajoute 32 € de courses et mets-le dans le Tricount Montagne');
    assert.match(r.text, /^Rien n'est encore ajouté : aucun Tricount où écrire n'est branché à Cortex\. Je la mets seulement dans Mes Dépenses \?$/);
    assert.deepStrictEqual([labels(r), spent()], [['Oui', 'Non'], []]);
    r = await ask('ctri00000', 'non');
    assert.deepStrictEqual([r.text, spent()], ['Rien n\'a été ajouté.', []]);

    const { tricount } = srv.tricountCards;
    const { id } = await tricount.add(URL_OK, { click: true });
    await tricount.choose(id, 'm-moi');

    // ---------- une phrase : relue, un oui, les deux ----------
    r = await ask('ctri00001', ORDER);
    if (r.ask?.what === 'category') r = await ask('ctri00001', 'Alimentation');
    assert.strictEqual(r.text, 'Rôti farci, 32 €, Tricount Montagne 2026, payé par toi, partagé en 10. Dans Mes Dépenses, ta part : 3,20 €. Je valide ?');
    assert.deepStrictEqual([labels(r), spent(), lines(), r.model], [['Je valide', 'Seulement Mes Dépenses', 'Non'], [], [], 0], 'rien avant le oui');
    r = await ask('ctri00001', 'Ouïe Jevalide');
    assert.match(r.text, /^Dis oui ou non\. Rôti farci/, 'au son : redemandé, jamais écrit');
    assert.deepStrictEqual([spent(), lines()], [[], []]);
    r = await ask('ctri00001', 'oui');
    assert.strictEqual(r.text, 'Ajoutée à Mes Dépenses : Boucher, rôti farci, 32,00 €, ta part 3,20 €, aujourd\'hui, Alimentation. Et ajoutée au Tricount Montagne 2026 : Rôti farci, 32 €, partagé en 10');
    assert.deepStrictEqual([spent(), lines()], [['Boucher, rôti farci 32/3.2 Montagne 2026'], ['Rôti farci -32.00 10']], 'le total débité et sa part');
    assert.deepStrictEqual([r.done.length, r.ask], [1, null]);
    r = await ask('ctri00001', 'oui', ['Oui ?']);
    assert.deepStrictEqual([spent().length, lines().length, r.model], [1, 1, 1], 'un second oui n\'écrit rien');
    // la ligne écrite n'est pas une carte à ajouter
    assert.deepStrictEqual((await srv.tricountCards.list()).cards.map((c) => c.desc), []);

    // ---------- le mois d'avant, entre six sur dix : repris, et dit ----------
    {
      const six = [MOI, BOB, ...others.slice(0, 4)];
      st.registry.all_registry_entry.push(entry('e-nov', { description: 'Musique novembre', date: '2026-11-03 11:00:00.000000', amount: eur('-18.00'), membership_owned: MOI, allocations: six.map((x) => [x, eur('-3.00')]) }));
      await ask('ctri00013', 'ajoute 18 € de musique dans le Tricount Montagne');
      r = await ask('ctri00013', 'Loisirs');
      assert.match(r.text, /^Musique, 18 €, Tricount Montagne 2026, payé par toi, partagé en 6, comme « Musique novembre »\. Dans Mes Dépenses, ta part : 3 €\. Je valide \?$/);
      await ask('ctri00013', 'non');
      st.registry.all_registry_entry.pop();
      await tricount.refresh(id, { click: true });
    }

    // ---------- trois jours plus tard, le débit : reconnu, jamais une deuxième ----------
    {
      const today = Parse.ymd(new Date());
      const debit = op('BOUCHERIE INVENTEE', 32, today, { bookedOn: Parse.ymd(new Date(Date.now() + 3 * 864e5)) });
      bank.list = [debit]; bank.lastRead = Date.now();
      const l = await srv.bankBox.list({ fresh: true });
      const row = l.rows.find((x) => x.ref === debit.ref);
      assert.strictEqual(row.state, 'likely', '« à comparer », jamais « à ajouter »');
      const card = l.likely.find((c) => c.key === debit.ref);
      assert.deepStrictEqual([card.maybe.map((x) => x.id), l.cards.length], [[db.expenses[0].id], 0], 'face à la dépense dite, reconnue par son total');
      await assert.rejects(srv.bankBox.send(debit.ref, { amount: '32', desc: 'Boucherie', category: 'Alimentation', date: today }), 'un ajout au prix entier est arrêté');
      assert.strictEqual(spent().length, 1);
      await srv.bankBox.same(debit.ref, db.expenses[0].id);
      const after = await srv.bankBox.list({ fresh: true });
      assert.deepStrictEqual([after.rows.find((x) => x.ref === debit.ref).state, spent(), lines().length], ['there', ['Boucher, rôti farci 32/3.2 Montagne 2026'], 1], 'reliée : sa part reste');
      assert.deepStrictEqual((await srv.tricountCards.list()).cards.length, 0);
      const places = await srv.tricountWrite.places();
      assert.ok(places.lines[`spend:${db.expenses[0].id}`], 'la fiche dit qu\'elle est déjà dans le Tricount');
      bank.list = [];
      for (const k of Object.keys(db.refs)) delete db.refs[k];
      clear();
    }

    // ---------- « Annuler » retire les deux ----------
    const both = async (chat, text = 'ajoute 32 € de courses et mets-le dans le Tricount Montagne') => { let x = await ask(chat, text); assert.match(x.text, /Je valide \?$/, x.text); x = await ask(chat, 'je valide'); return x; };
    r = await both('ctri00002');
    r = await ask('ctri00002', 'annule');
    assert.strictEqual(r.text, 'Annulé : Courses n\'est plus dans Mes Dépenses ni dans le Tricount Montagne 2026');
    assert.deepStrictEqual([spent(), lines(), r.done], [[], [], []]);
    // changée dans Tricount par un autre : ni l'un ni l'autre, et c'est dit
    r = await both('ctri00002');
    st.registry.all_registry_entry[0].RegistryEntry.description = 'Courses et vin';
    r = await ask('ctri00002', 'annule');
    assert.match(r.text, /^Rien n'est annulé\. Dans le Tricount Montagne 2026 : Quelqu'un a changé cette ligne.*Dans Mes Dépenses, elle y est toujours\.$/);
    assert.deepStrictEqual([spent().length, lines().length, r.done.length], [1, 1, 1]);
    // changée dans Mes Dépenses : retirée du Tricount seulement, et c'est dit
    st.registry.all_registry_entry[0].RegistryEntry.description = 'Courses';
    db.expenses[0].desc = 'Courses du samedi';
    r = await ask('ctri00002', 'annule');
    assert.match(r.text, /^Retirée du Tricount Montagne 2026, mais toujours dans Mes Dépenses : .*a changé/);
    assert.deepStrictEqual([spent().length, lines().length], [1, 0]);
    clear();

    // ---------- en deux temps ----------
    r = await ask('ctri00003', 'ajoute 40 € de courses');
    assert.deepStrictEqual(spent(), ['Courses 40/-']);
    r = await ask('ctri00003', 'et mets ça aussi dans le Tricount Montagne, seulement avec Zoé');
    assert.strictEqual(r.text, 'Courses, 40 €, Tricount Montagne 2026, payé par toi, partagé entre toi et Zoé. Dans Mes Dépenses, ta part passe à 20 €. Je valide ?');
    assert.deepStrictEqual([labels(r), spent(), lines()], [['Je valide', 'Non'], ['Courses 40/-'], []]);
    r = await ask('ctri00003', 'plutôt sans Bob');
    assert.match(r.text, /partagé en 9, sans Bob.*ta part passe à 4,4[45] €\. Je valide \?$/, 'relue avec le nouveau partage');
    r = await ask('ctri00003', 'seulement avec Zoé');
    r = await ask('ctri00003', 'oui');
    assert.strictEqual(r.text, 'Ajoutée au Tricount Montagne 2026 : Courses, 40 €, partagé entre toi et Zoé. Dans Mes Dépenses, ta part est maintenant 20 €');
    assert.deepStrictEqual([spent(), lines()], [['Courses 40/20 Montagne 2026'], ['Courses -40.00 2']]);
    r = await ask('ctri00003', 'mets-la dans le Tricount Montagne');
    assert.match(r.text, /^Je n'ai rien écrit de plus : elle est déjà dans/);
    assert.strictEqual(lines().length, 1);
    clear();
    r = await ask('ctri00003', 'ajoute 40 € de courses');
    await ask('ctri00003', 'mets-la dans le Tricount');
    r = await ask('ctri00003', 'je valide');
    r = await ask('ctri00003', 'annule');
    assert.deepStrictEqual([/^Annulé : Courses/.test(r.text), spent(), lines()], [true, [], []], r.text);
    // sans dépense avant : dit, rien
    r = await ask('ctri00004', 'mets ça dans le Tricount Montagne');
    assert.match(r.text, /^Je n'ai rien écrit : je ne sais pas de quelle dépense tu parles/);

    // dit pendant une question sur la dépense : la question reste, puis le Tricount
    await ask('ctri00004', 'ajoute une dépense');
    r = await ask('ctri00004', 'et mets-la dans le Tricount Montagne');
    assert.strictEqual(r.text, 'Combien, en tout ?');
    await ask('ctri00004', '9 euros');
    r = await ask('ctri00004', 'du pain');
    assert.match(r.text, /^Pain, 9 €, Tricount Montagne 2026, payé par toi, partagé en 10\. Dans Mes Dépenses, ta part : 0,90 €\. Je valide \?$/);
    await ask('ctri00004', 'non');

    // ---------- non ; seulement Mes Dépenses ; un autre message ----------
    r = await ask('ctri00005', 'ajoute 9 € de pain dans le Tricount Montagne');
    r = await ask('ctri00005', 'non');
    assert.deepStrictEqual([r.text, spent(), lines()], ['Rien n\'a été ajouté.', [], []]);
    await ask('ctri00005', 'ajoute 9 € de pain dans le Tricount Montagne');
    await ask('ctri00005', 'quel temps fait-il ?', ['Beau.']);
    r = await ask('ctri00005', 'oui', ['Oui ?']);
    assert.deepStrictEqual([r.model, spent(), lines()], [1, [], []], 'le oui ne vaut plus');
    await ask('ctri00005', 'ajoute 9 € de pain dans le Tricount Montagne');
    r = await ask('ctri00005', 'Seulement Mes Dépenses');
    assert.deepStrictEqual([spent(), lines()], [['Pain 9/-'], []], r.text);
    clear();
    r = await ask('ctri00005', 'ajoute 9 € de pain dans le Tricount Zanzibar');
    assert.strictEqual(r.text, 'Je ne trouve pas de Tricount « Zanzibar ». Dans quel Tricount : Montagne 2026 ?');
    r = await ask('ctri00005', 'Montagne 2026');
    assert.match(r.text, /Je valide \?$/);
    r = await ask('ctri00005', 'pour nous deux');
    assert.match(r.text, /^Avec qui \?/);
    r = await ask('ctri00005', 'Zoé');
    assert.match(r.text, /partagé entre toi et Zoé.*ta part : 4,50 €/);
    await ask('ctri00005', 'non');

    // ---------- l'un des deux échoue : lequel est fait ----------
    db.fail = 500; // Mes Dépenses refuse : le Tricount n'est pas touché
    r = await both('ctri00006');
    assert.match(r.text, /^Je n'ai rien ajouté|Redis la même phrase/);
    assert.deepStrictEqual([spent(), lines()], [[], []]);
    clear();
    srv.spending.state.manual = {};
    st.override = (req) => (req.method === 'POST' && /registry-entry/.test(req.url) ? [400, { Error: [{ error_description: 'non' }] }] : null);
    r = await both('ctri00007');
    assert.match(r.text, /^Ajoutée à Mes Dépenses : Courses.*Dans le Tricount Montagne 2026, rien n'est écrit : /);
    assert.deepStrictEqual([spent(), lines(), r.done.length], [['Courses 32/3.2 Montagne 2026'], [], 1]);
    st.override = null;
    r = await ask('ctri00007', 'mets-la dans le Tricount Montagne');
    r = await ask('ctri00007', 'oui');
    assert.deepStrictEqual([spent().length, lines()], [1, ['Courses -32.00 10']], r.text);
    clear();
    // réponse perdue par Tricount : redite, jamais deux lignes
    st.lose = 'after';
    r = await both('ctri00008');
    assert.deepStrictEqual([spent().length, lines().length], [1, 1], r.text);
    if (/je ne sais pas/.test(r.text)) { await ask('ctri00008', 'mets-la dans le Tricount Montagne'); r = await ask('ctri00008', 'oui'); }
    assert.deepStrictEqual([spent().length, lines().length], [1, 1], r.text);
    clear();
    // une ligne d'un autre qui ressemble : une question, puis ce qu'il dit
    const twin = () => st.registry.all_registry_entry.push(entry('e-ada' + st.seen.length, { description: 'Courses', date: new Date().toISOString().replace('T', ' ').replace('Z', '000'), amount: eur('-32.00'), membership_owned: BOB, allocations: [[BOB, eur('-32.00')]] }));
    twin();
    r = await both('ctri00009');
    assert.match(r.text, /^Ajoutée à Mes Dépenses.*Pas encore dans le Tricount Montagne 2026 : il y a déjà « Courses », 32,00 €, aujourd'hui, payé par Bob.*Je l'ajoute quand même \?$/);
    assert.deepStrictEqual([labels(r), spent().length, lines().length], [['Ajouter quand même', 'C\'est la même'], 1, 1]);
    assert.doesNotMatch(r.text, /[<>]/);
    r = await ask('ctri00009', 'C\'est la même');
    assert.deepStrictEqual([spent().length, lines().length], [1, 1], r.text);
    clear(); twin();
    r = await both('ctri00009');
    r = await ask('ctri00009', 'Ajouter quand même');
    assert.deepStrictEqual([spent().length, lines().length], [1, 2], r.text);
    r = await ask('ctri00009', 'annule');
    assert.deepStrictEqual([spent().length, lines().length], [0, 1], 'jamais la ligne d\'un autre : ' + r.text);
    clear();
    // la banque l'avait déjà mise dans Mes Dépenses : « c'est la même », et la ligne part d'elle
    db.expenses.push({ id: 'dejala', desc: 'Courses', note: '', amount: 32, category: 'Alimentation', date: Parse.ymd(new Date()), myShare: null, sharedWith: '', eventId: null });
    srv.spending.cache = null;
    r = await both('ctri00010');
    assert.match(r.text, /^Pas encore ajoutée\. Il y a déjà « Courses »/);
    r = await ask('ctri00010', 'C\'est la même');
    assert.deepStrictEqual([spent(), lines()], [['Courses 32/3.2 Montagne 2026'], ['Courses -32.00 10']], r.text);
    clear();

    // ---------- jamais l'assistant, ni une phrase qui n'est pas la sienne ; rien au modèle, rien en clair ----------
    r = await ask('ctri00011', ORDER, ['Redis-le toi-même.'], { said: false });
    assert.deepStrictEqual([r.model, spent(), lines()], [1, [], []]);
    assert.strictEqual((await post('/api/ai/chat', { chatId: 'ctri00011', text: ORDER, said: true }, { 'X-Cortex-Chat': 'ctri00011' })).status, 403);
    for (const p of ['/api/tricount/write', '/api/tricount/write/undo']) assert.strictEqual((await post(p, {}, { 'X-Cortex-Chat': 'ctri00011' })).status, 403);
    await both('ctri00012', 'ajoute 23,45 € de ciné et mets-le dans le Tricount Montagne');
    await ask('ctri00012', 'et samedi, j\'ai quoi ?', ['Rien.']);
    assert(!/23[,.]45|[Cc]iné|Montagne/.test(JSON.stringify(M.requests)), 'rien vers le modèle');
    assert(!/23,45|ciné|Montagne/.test(fs.readFileSync(path.join(dir, 'chats', 'ctri00012.json'), 'utf8').replace(/"sealed":"[^"]*"/g, '')), 'rien en clair');
    clear();

    // ---------- arrêtée avant d'être faite (Siri sans l'argent) : rien de lu ----------
    {
      const asked = [];
      const no = new Proxy({}, { get: (o, k) => () => { asked.push(k); throw new Error(String(k)); } });
      const say = new SpendSay({ client: { status: () => ({ connected: true }) }, undo: no, spending: no, tricount: { on: () => true, _lists: () => [], add: no.add }, changed: () => asked.push('changed') });
      assert.strictEqual(typeof say.take('c', ORDER), 'function');
      say._chat('c').ask = { what: 'tri', at: Date.now(), names: [], fields: { tri: {} }, lists: [], text: 'Je valide ?' };
      assert.strictEqual(typeof say.take('c', 'oui'), 'function');
      say._chat('c').last = { id: 'x', at: Date.now() };
      assert.strictEqual(typeof say.take('c', 'mets-la dans le Tricount Montagne'), 'function');
      await new Promise((ok) => { setTimeout(ok, 20); });
      assert.deepStrictEqual(asked, []);
    }

    // ---------- par Siri : le raccourci relancé, un « oui » ne vaut qu'après la relecture ----------
    {
      const { Siri } = require(repo + '/lib/siri');
      const siri = new Siri({ dir: fs.mkdtempSync(path.join(scratch, 'siri-')), direct: srv.direct, unheard: (c) => srv.spendSay.unheard(c) });
      const { id: phone } = siri.create('iPhone inventé');
      siri.set(phone, { money: true });
      const engine = async ({ chatId, text }, res) => { res.write(`data: ${JSON.stringify({ type: 'text', delta: await srv.spendSay.take(chatId, text)() })}\n\n`); res.end(); };
      const tell = async (text, next = 'encore') => flat((await siri.ask(phone, { text, next }, engine)).say);
      assert.match(await tell('ajoute 32 € de courses et mets-le dans le Tricount Montagne', 'début'), /Je valide \?/);
      assert.match(await tell('je valide', 'début'), /^Courses, 32 €, Tricount Montagne 2026.*Je valide \?/, 'relue d\'abord');
      assert.deepStrictEqual([spent(), lines()], [[], []]);
      assert.match(await tell('oui, je valide'), /^Ajoutée à Mes Dépenses/);
      assert.deepStrictEqual([spent().length, lines().length], [1, 1]);
      clear();
    }

    // ---------- l'écran ----------
    let pw;
    try { pw = require('./browser'); browser = await pw.chromium.launch(); } catch (e) { if (process.env.CORTEX_TEST_BROWSER === '1') throw e; console.log('tricount say : OK (écran sauté)'); return; }
    const errors = [];
    for (const phone of [false, true]) {
      const at = phone ? 'iphone' : 'pc';
      clear();
      const ctx = await browser.newContext({ ...(phone ? pw.devices['iPhone 13'] : { viewport: { width: 1366, height: 768 } }), reducedMotion: 'reduce', locale: 'fr-FR', timezoneId: 'Europe/Paris' });
      await browserTrust(ctx, srv);
      const p = await ctx.newPage();
      p.setDefaultTimeout(8000);
      p.on('pageerror', (e) => errors.push(`${at} : ${e.message}`));
      await p.goto(srv.url + (phone ? '/m.html' : '/'));
      await p.evaluate((x) => { if (x) window.goScreen('chat'); else { window.setPanel(true); window.setRightTab('ai'); } }, phone);
      if (phone) await p.evaluate(() => document.querySelector('#new').click()); else await p.click('#aiNew');
      const box = phone ? '#q' : '#aiInput'; const strip = phone ? '#direct' : '#aiDirect';
      const idle = () => p.waitForFunction((x) => (x ? !state.busy : !aiState.busy), phone);
      const shot = async (what) => { if (process.env.CORTEX_SHOTS) { fs.mkdirSync(process.env.CORTEX_SHOTS, { recursive: true }); await p.screenshot({ path: path.join(process.env.CORTEX_SHOTS, `voix-tricount-${at}-${what}.png`) }); } };
      M.script([]);
      await p.fill(box, 'ajoute 32 € de courses et mets-le dans le Tricount Montagne');
      if (phone) await p.evaluate(() => document.querySelector('#f').requestSubmit()); else await p.press(box, 'Enter');
      await p.waitForSelector(`${strip} [data-dr-say]`); await idle();
      assert.deepStrictEqual(await p.locator(`${strip} button:visible`).allInnerTexts(), ['Je valide', 'Seulement Mes Dépenses', 'Non'], at);
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), at);
      await shot('relue');
      await p.click(`${strip} [data-dr-say="Je valide"]`);
      await p.waitForSelector(`${strip} [data-dr="undo"]`); await idle();
      assert.deepStrictEqual([spent().length, lines().length], [1, 1], at);
      await shot('ajoutee');
      await p.click(`${strip} [data-dr="undo"]`);
      await p.locator(strip).getByText('Annulé : Courses').waitFor();
      assert.deepStrictEqual([spent().length, lines().length], [0, 0], at);
      await ctx.close();
    }
    assert.deepStrictEqual(errors, []);
    console.log('tricount say : OK');
  } finally {
    await browser?.close();
    await close();
    app.server.close();
    tri.server.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
