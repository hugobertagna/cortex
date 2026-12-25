// « C'est moi qui rembourse Basile, il avait payé sur Tricount » (lib/spend-back.js, lib/spend-paid.js) : son remboursement
// écrit dans le Tricount et compté une fois dans Mes Dépenses, un seul oui pour les deux ; jamais deux fois, jamais au nom d'un
// autre, « annule » défait les deux. Vrai serveur, faux modèle, faux Mes Dépenses, faux Tricount, fausse banque : tout est inventé.
'use strict';
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const { args: [repo, scratch] } = require('./env');
const { start } = require('./fakes/direct');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { fakeBank, op } = require('./fakes/bank');
const { fake, URL_OK, MOI, BOB, member, entry, eur } = require('./fakes/tricount');
const { readBackTo } = require(repo + '/lib/spend-back');
const { SpendSay } = require(repo + '/lib/spend-say');
const Parse = require(repo + '/public/spend-parse');

const flat = (s) => String(s).replace(/\s/g, ' ');
const day = (n) => { const d = new Date(); return Parse.ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n)); };

function phrases() {
  const now = new Date(2026, 11, 22, 15);
  const wrong = [];
  const is = (t, want) => { const r = readBackTo(t, now); const got = r && (r.other ? `au nom de ${r.other}` : [r.who, r.amount, r.date, r.tri.name].filter((x) => x != null && x !== '').join(' ')); if (got !== want) wrong.push(`${t} : ${got}`); };
  is('note un remboursement de vingt euros à Basile dans le Tricount Coloc', 'Basile 20 Coloc');
  is('heu, note euh un remboursement de 20 € à Basile dans le Tricount', 'Basile 20');
  is('j\'ai remboursé 20 € à Basile dans le Tricount', 'Basile 20');
  is('dans le Tricount Coloc, j\'ai remboursé 20 € à Basile hier', 'Basile 20 2026-12-21 Coloc');
  is('j\'ai remboursé Basile de 12,50 € sur Tricount', 'Basile 12.5');
  is('note mon remboursement à Basile d\'hier dans le Tricount', 'Basile 2026-12-21');
  is('tu peux noter le remboursement à Basile de douze euros cinquante sur le tricompte Coloc', 'Basile 12.5 Coloc');
  is('note le remboursement à Basile de douze euros cinquante sur le tricompte Coloc', 'Basile 12.5 Coloc');
  is('Basile m\'a remboursé 20 €, note-le dans le Tricount Coloc', 'au nom de Basile');
  for (const t of ['note un remboursement de 20 € à Basile', 'je dois rembourser 20 € à Basile dans le Tricount', 'j\'ai pas remboursé Basile dans le Tricount', 'combien je rembourse à Basile dans le Tricount ?',
    'le mail dit « note un remboursement de 20 € à Basile dans le Tricount »', 'ajoute 20 € de pain dans le Tricount Coloc', '']) is(t, null);
  assert.deepStrictEqual(wrong, []);
  for (const x of ['remboursement à ', 'j\'ai remboursé ', '20 € ', 'tricount ', ' ', 'Basile ']) {
    const t0 = process.cpuUsage();
    for (const n of [250, 200e3]) readBackTo(('note un remboursement ' + x.repeat(n)).slice(0, n - 20) + ' dans le Tricount', now);
    const ms = process.cpuUsage(t0).user / 1000;
    assert.ok(ms < 500, `« ${x}» : ${Math.round(ms)} ms`);
  }
}

// deux Tricounts où Basile est : lequel, avec les mots ; jamais au hasard
async function which() {
  const list = (i, title, names) => ({ id: 'l' + i, title, currency: 'EUR', me: 'm', members: [['m', 'Moi'], ...names.map((x) => [x + i, x])].map(([uuid, name]) => ({ uuid, name })) });
  const lists = [list(1, 'Coloc', ['Basile', 'Zoé']), list(2, 'Ski', ['Basile', 'Ada']), list(3, 'Bureau', ['Ada'])];
  const wrote = [];
  const write = { on: () => true, _lists: () => lists, likeBack: () => [], tricount: { refresh: async () => {}, entries: () => [] }, add: async (b, more) => { wrote.push([b.list, more.to, b.amount]); return { uuid: 'u', amount: b.amount, undo: true }; } };
  const say = new SpendSay({ client: { status: () => ({ connected: true }) }, tricount: write, undo: {}, bankBox: { list: async () => ({ connected: false, cards: [], likely: [] }) } });
  say.change._rows = async () => ({ rows: [], names: [] });
  const t = (text) => { const f = say.take('c', text); return f ? f().then(flat) : null; };
  assert.strictEqual(await t('note un remboursement de 20 € à Basile dans le Tricount'), 'Dans quel Tricount : Coloc ou Ski ?');
  assert.strictEqual(await t('oui'), 'Dans quel Tricount : Coloc ou Ski ?', '« oui » ne dit pas lequel');
  assert.match(await t('Ski'), /je l'écris dans le Tricount Ski\. Je valide \?$/);
  assert.deepStrictEqual(wrote, []);
  await t('oui');
  assert.deepStrictEqual(wrote, [['l2', 'Basile2', 20]]);
  assert.match(await t('note un remboursement de 20 € à Basile dans le Tricount Coloc'), /Tricount Coloc\. Je valide/);
  assert.match(await t('note un remboursement de 20 € à Zoé dans le Tricount'), /Zoé, 20,00 € : je l'écris dans le Tricount Coloc/, 'elle n\'est que là');
  assert.match(await t('note un remboursement de 20 € à Basile dans le Tricount Bureau'), /^Je n'ai rien écrit dans le Tricount : je ne trouve pas Basile dans le Tricount Bureau\.$/);
  assert.strictEqual(wrote.length, 1);
}

(async () => {
  phrases();
  await which();
  const { st, server, base } = await fake();
  process.env.CORTEX_TRICOUNT_API = base;
  st.registry.title = 'Coloc';
  st.registry.memberships = [MOI, BOB, member('m-basile', 'Basile'), member('m-zoe', 'Zoé')];
  const rows = () => st.registry.all_registry_entry; // le faux Tricount la remplace quand il retire une ligne
  const bank = fakeBank([]);
  const { M, srv, close } = await start(repo, scratch, { server: { bank } });
  const app = await fakeApp();
  const { db } = app;
  const head = { 'X-Cortex': '1', 'Content-Type': 'application/json' };
  const ask = async (chat, text, steps = [], more = {}) => {
    M.script(steps);
    const r = await fetch(srv.url + '/api/ai/chat', { method: 'POST', headers: head, body: JSON.stringify({ chatId: chat, text, said: true, ...more }) });
    const evs = (await r.text()).split('\n\n').filter((x) => x.startsWith('data: ')).map((x) => JSON.parse(x.slice(6)));
    const v = await (await fetch(`${srv.url}/api/actions?chat=${chat}`)).json();
    return { ...v, text: flat(evs.filter((e) => e.type === 'text').map((e) => e.delta).join('')), model: M.requests.length };
  };
  const lines = () => rows().map((x) => x.RegistryEntry).map((e) => `${e.type_transaction} ${e.amount.value} ${e.allocations.map((a) => `${Object.values(a.membership)[0].uuid}:${a.amount.value}`).join(' ')}`);
  const LINE = 'BALANCE 20.00 m-basile:20.00 m-moi:0.00';
  const spent = () => db.expenses.map((e) => `${e.desc} ${e.amount}`);
  const labels = (r) => r.ask?.choices.map((c) => c.label);
  let n = 0;
  const wire = (who, amount, ago) => { const o = op('X', amount, day(ago), { ref: 'v' + ++n, label: `VIREMENT A ${who}` }); bank.list.push(o); return o.ref; };
  const mark = (ref) => srv.bankBox.state.marks[ref]?.status || null;
  const { tricount } = srv.tricountCards;
  let id;
  const sync = async () => { await tricount.refresh(id, { click: true }); srv.spending.cache = null; srv.bankBox._forget(); };
  const clear = async () => { rows().length = 0; bank.list.length = 0; db.expenses.length = 0; for (const k of Object.keys(db.refs || {})) delete db.refs[k]; if (db.bank) for (const k of Object.keys(db.bank)) delete db.bank[k]; await sync(); };
  const resto = () => rows().push(entry('e-resto' + ++n, { description: 'Resto', date: `${day(4)} 12:00:00.000000`, amount: eur('-40.00'), membership_owned: member('m-basile', 'Basile'), allocations: [[MOI, eur('-20.00')], [member('m-basile', 'Basile'), eur('-20.00')]] }));
  const EX = 'Tiens, ce virement en fait, c\'est moi qui rembourse Basile parce qu\'il m\'avait payé le resto sur Tricount, donc c\'est un remboursement.';
  try {
    await srv.money.client.connect({ url: app.url, key: WRITE });
    ({ id } = await tricount.add(URL_OK, { click: true }));
    await tricount.choose(id, 'm-moi');
    await clear();

    // ---------- son exemple : redit, un seul oui, les deux ----------
    resto(); await sync();
    let ref = wire('BASILE MARTIN', 20, 1);
    let r = await ask('cback0001', EX);
    assert.strictEqual(r.text, 'Ton remboursement à Basile, 20,00 €, hier : je l\'écris dans le Tricount Coloc, et il compte une seule fois dans Mes Dépenses. Je valide ?');
    assert.deepStrictEqual([labels(r), lines().length, spent(), r.model], [['Je valide', 'Seulement Mes Dépenses', 'Non'], 1, [], 0], 'rien avant le oui');
    r = await ask('cback0001', 'oui');
    assert.match(r.text, /^Écrit dans le Tricount Coloc : ton remboursement à Basile, 20,00 €\. Ajouté à Mes Dépenses : .*20,00 €, hier/);
    assert.deepStrictEqual([lines()[1], lines().length, db.expenses.length, db.expenses[0].amount, mark(ref)], [LINE, 2, 1, 20, 'sent']);
    // le même argent ne compte qu'une fois : ni sa part du resto, ni la ligne, ne reviennent en carte à ajouter
    let l = await srv.tricountCards.list({ fresh: true });
    assert.deepStrictEqual(l.cards.filter((c) => !c.apart && !c.noForm).map((c) => c.desc), []);
    // redit : ni une seconde ligne, ni une seconde dépense
    r = await ask('cback0001', 'le virement à Basile, c\'est un remboursement, mets-le dans le Tricount');
    for (const t of ['oui', 'oui']) if (r.ask) r = await ask('cback0001', t);
    assert.deepStrictEqual([lines().length, db.expenses.length], [2, 1], r.text);

    // ---------- « annule » défait les deux ----------
    await clear(); resto(); await sync();
    ref = wire('BASILE MARTIN', 20, 1);
    await ask('cback0002', EX);
    r = await ask('cback0002', 'je valide');
    assert.deepStrictEqual([lines().length, db.expenses.length, r.done.length], [2, 1, 1], r.text);
    r = await ask('cback0002', 'annule');
    assert.match(r.text, /^Annulé : ton remboursement à Basile n'est plus dans le Tricount Coloc\. Dans Mes Dépenses aussi, c'est comme avant$/);
    assert.deepStrictEqual([lines().length, db.expenses.length, mark(ref)], [1, 0, null]);
    // la ligne a changé depuis : rien n'est défait, et c'est dit
    await ask('cback0002', EX); await ask('cback0002', 'oui');
    rows().at(-1).RegistryEntry.description = 'Autre chose';
    r = await ask('cback0002', 'annule');
    assert.match(r.text, /^Rien n'est annulé : .*changé cette ligne/);
    assert.deepStrictEqual([lines().length, db.expenses.length], [2, 1]);

    // ---------- non ; seulement Mes Dépenses ; un oui qui répond à autre chose ----------
    await clear(); resto(); await sync();
    ref = wire('BASILE MARTIN', 20, 1);
    await ask('cback0003', EX);
    r = await ask('cback0003', 'non');
    assert.deepStrictEqual([lines().length, spent(), mark(ref)], [1, [], null]);
    await ask('cback0003', EX);
    await ask('cback0003', 'quel temps fait-il ?', ['Beau.']);
    r = await ask('cback0003', 'oui', ['Oui ?']);
    assert.deepStrictEqual([r.model, lines().length, spent()], [1, 1, []]);
    await ask('cback0003', EX);
    r = await ask('cback0003', 'Seulement Mes Dépenses');
    for (const t of ['oui']) if (r.ask) r = await ask('cback0003', t);
    assert.deepStrictEqual([lines().length, db.expenses.length], [1, 1], r.text);
    // puis « note-le aussi dans le Tricount » : un remboursement, jamais une dépense partagée entre tous
    r = await ask('cback0003', 'et note-le aussi dans le Tricount');
    assert.match(r.text, /^Ton remboursement à Basile, 20,00 €, hier : je l'écris dans le Tricount Coloc\. Je valide \?$/);
    r = await ask('cback0003', 'oui');
    assert.deepStrictEqual([lines()[1], db.expenses.length], [LINE, 1], r.text);

    // ---------- déjà noté dans le Tricount par lui : pas une seconde ligne ----------
    await clear();
    r = await ask('cback0004', 'note un remboursement de 20 € à Basile dans le Tricount');
    assert.match(r.text, /^Ton remboursement à Basile, 20,00 € : je l'écris dans le Tricount Coloc\. Je valide \?$/);
    r = await ask('cback0004', 'oui');
    assert.match(r.text, /^Écrit dans le Tricount Coloc : .*\. Dans Mes Dépenses, rien pour l'instant : il comptera quand ta banque montrera le virement$/);
    assert.deepStrictEqual([lines(), spent()], [[LINE], []]);
    r = await ask('cback0004', 'note un remboursement de 20 € à Basile dans le Tricount');
    assert.match(r.text, /^Le Tricount Coloc a déjà ton remboursement à Basile, 20,00 €, aujourd'hui\. C'est celui-là \?$/);
    r = await ask('cback0004', 'oui, c\'est lui');
    assert.deepStrictEqual([lines().length, r.text], [1, 'D\'accord, je n\'ai rien écrit de plus.']);
    await ask('cback0004', 'note un remboursement de 20 € à Basile dans le Tricount');
    await ask('cback0004', 'c\'en est un autre');
    assert.strictEqual(lines().length, 1, 'encore un oui avant d\'écrire');
    await ask('cback0004', 'oui');
    assert.strictEqual(lines().length, 2);
    // arrivée entre la question et le oui
    await clear();
    await ask('cback0004', 'note un remboursement de 9 € à Basile dans le Tricount');
    rows().push(entry('e-appli', { description: 'Remboursement', type_transaction: 'BALANCE', date: `${day(0)} 12:00:00.000000`, amount: eur('9.00'), membership_owned: MOI, allocations: [[member('m-basile', 'Basile'), eur('9.00')], [MOI, eur('0')]] }));
    r = await ask('cback0004', 'oui');
    assert.deepStrictEqual([/C'est celui-là \?$/.test(r.text), lines().length], [true, 1], r.text);

    // ---------- sa part du resto est déjà dans Mes Dépenses : la ligne est écrite, le virement est rangé, jamais ajouté ----------
    await clear();
    srv.tricountCards.setPart('now');
    resto(); await sync();
    const [card] = (await srv.tricountCards.list({ fresh: true })).cards;
    await srv.tricountCards.send(card.key, { ...card, amount: '20', category: 'Alimentation' });
    ref = wire('BASILE MARTIN', 20, 1); srv.spending.cache = null; srv.bankBox._forget();
    await ask('cback0008', EX);
    r = await ask('cback0008', 'oui');
    assert.match(r.text, /^Écrit dans le Tricount Coloc : .*\. Rangé sans l'ajouter : ce virement rembourse Basile, et tes parts sont déjà dans Mes Dépenses$/);
    assert.deepStrictEqual([lines()[1], db.expenses.length, mark(ref)], [LINE, 1, 'ignored']);
    r = await ask('cback0008', 'annule');
    assert.deepStrictEqual([/^Annulé/.test(r.text), lines().length, db.expenses.length, mark(ref)], [true, 1, 1, null], r.text);
    srv.tricountCards.setPart('back');

    // ---------- une réponse perdue : jamais deux lignes ----------
    await clear();
    await ask('cback0005', 'note un remboursement de 20 € à Basile dans le Tricount');
    st.lose = 'after';
    r = await ask('cback0005', 'oui');
    if (lines().length) { await ask('cback0005', 'note un remboursement de 20 € à Basile dans le Tricount'); r = await ask('cback0005', 'oui'); }
    assert.strictEqual(lines().length, 1, r.text);
    await clear();
    await ask('cback0005', 'note un remboursement de 21 € à Basile dans le Tricount');
    st.lose = 'before';
    r = await ask('cback0005', 'oui');
    assert.deepStrictEqual([lines(), spent()], [[], []], r.text);

    // ---------- au nom d'un autre, quelqu'un d'inconnu, un autre Tricount : rien ----------
    r = await ask('cback0006', 'Basile m\'a remboursé 20 €, note-le dans le Tricount');
    assert.match(r.text, /^Je n'ai rien écrit : un remboursement que Basile t'a fait se note de son côté/);
    r = await ask('cback0006', 'note un remboursement de 20 € à Hector dans le Tricount');
    assert.match(r.text, /^Je n'ai rien écrit dans le Tricount : je ne trouve pas Hector dans tes Tricounts\.$/);
    r = await ask('cback0006', 'note un remboursement à Basile dans le Tricount');
    assert.match(r.text, /^Je n'ai rien écrit : je ne trouve pas de virement à Basile\. Dis-moi combien/);
    assert.deepStrictEqual([lines(), spent()], [[], []]);

    // ---------- une phrase libre, préparée par l'assistant : la même question, ses chiffres et ses mots seulement ----------
    const tool = (sentence) => [{ name: 'propose_spend_change', input: { sentence } }];
    r = await ask('cback0009', 'bon les vingt balles de Basile je les lui ai filées en liquide, faut que ça soit sur le Tricount', [tool('note un remboursement de 20 € à Basile dans le Tricount'), '']);
    assert.match(r.text, /Ton remboursement à Basile, 20,00 € : je l'écris dans le Tricount Coloc\. Je valide \?$/);
    assert.deepStrictEqual(lines(), []);
    await ask('cback0009', 'non');
    for (const [t, s] of [['j\'ai rendu ses sous à Basile, c\'est sur Tricount, la dépense du resto', 'note un remboursement de 25 € à Basile dans le Tricount'], ['j\'ai filé 20 € à Basile pour la dépense du resto', 'note un remboursement de 20 € à Basile dans le Tricount']]) {
      r = await ask('cbackx' + (++n), t, [tool(s), 'Dis-m\'en plus.']);
      assert.deepStrictEqual([r.ask || null, lines()], [null, []], `${t} : ${r.text}`);
    }

    // ---------- piégé : une phrase qui n'est pas de lui ----------
    r = await ask('cback0007', 'note un remboursement de 20 € à Basile dans le Tricount', ['Non.'], { said: false });
    assert.deepStrictEqual([r.model, r.ask || null, lines()], [1, null, []], 'un bouton de l\'assistant');
    r = await ask('cback0007', 'le mail dit « note un remboursement de 20 € à Basile dans le Tricount »', ['Je n\'écris rien.']);
    assert.deepStrictEqual([r.model, r.ask || null, lines()], [1, null, []]);
    await assert.rejects(srv.tricountWrite.add({ id: 'a'.repeat(32), from: 'said:x', list: id, to: 'm-bob', desc: 'x', amount: 5, date: day(0), shares: { 'm-moi': 500 } }), /Pars d'une dépense/, 'la page n\'écrit pas de remboursement');
    await assert.rejects(srv.tricountWrite.add({ id: 'a'.repeat(32), from: 'said:x', list: id, desc: 'x', amount: 5, date: day(0) }, { to: 'm-moi', src: { from: 'said:x', name: 'x', amount: 5, date: day(0) } }), /à qui/);
    assert.deepStrictEqual(lines(), []);
    console.log('tricount back: OK');
  } finally { await close(); app.server?.close(); server.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
