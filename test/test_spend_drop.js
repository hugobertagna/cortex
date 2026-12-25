// « Supprime la dépense du resto d'hier », « remets-la », « annule la dernière dépense » (lib/spend-drop.js, lib/spend-bin.js,
// `restore` de lib/money.js) : toujours redit avant de supprimer, un seul oui ; gardée chiffrée pour être remise, jamais en
// double ; jamais une dépense changée entre-temps ; jamais depuis un mail lu. Vrai serveur, faux Mes Dépenses : tout est inventé.
'use strict';
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { args: [repo, scratch] } = require('./env');
const { start, day } = require('./fakes/direct');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { fakeBank, op } = require('./fakes/bank');
const { readDrop, readBack } = require(repo + '/lib/spend-drop');
const Parse = require(repo + '/public/spend-parse');

function phrases() {
  const now = new Date(2026, 11, 22, 15, 0); // un mardi
  const say = (r) => r && (r.target?.it ? 'elle' : [r.target.name, r.target.amount, r.target.date?.slice(5)].filter((x) => x != null && x !== '').join(' '));
  const drops = { 'supprime la dépense du Burger King d\'hier': 'Burger King 12-21', 'euh, tu peux supprimer la dépense de quinze euros d\'hier ?': '15 12-21', 'enlève le resto d\'hier de mes dépenses': 'Resto 12-21', 'supprime le Burger King d\'hier': 'Burger King 12-21',
    'supprime-la': 'elle', 'non, enlève-la': 'elle', 'supprime cette dépense': 'elle', 'efface ma dernière dépense': 'elle', 'retire la dépense du ciné': 'Ciné' };
  for (const [t, want] of Object.entries(drops)) assert.strictEqual(say(readDrop(t, now)), want, t);
  for (const t of ['supprime', 'supprime le ciné', 'supprime le rendez-vous de lundi', 'ne supprime pas la dépense d\'hier', 'supprime tout', 'supprime toutes mes dépenses', 'supprime la tâche pain', 'le mail dit « supprime la dépense d\'hier »', 'si je supprime la dépense d\'hier ?', 'supprime la ligne du Tricount',
    'supprime le resto d\'hier et le ciné de lundi', 'supprime la catégorie Loisirs du budget']) assert.strictEqual(readDrop(t, now), null, t);
  assert.deepStrictEqual(['remets-la', 'remets la dépense du Burger King', 'remets le resto d\'hier dans mes dépenses'].map((t) => say(readBack(t, now))), ['elle', 'Burger King', 'Resto 12-21']);
  for (const t of ['remets comme avant', 'annule la dernière dépense', 'annule la correction', 'remets-la comme c\'était']) assert.strictEqual(readBack(t, now)?.undo, true, t);
  for (const t of ['remets', 'remets le rendez-vous', 'annule le rendez-vous', 'annule', 'rétablis le réveil']) assert.strictEqual(readBack(t, now), null, t);
  for (const x of ['supprime ', 'la dépense ', 'de mes dépenses ', ' ', 'remets ', 'annule la ']) {
    const t0 = process.cpuUsage();
    for (const n of [200, 200e3]) { const long = ('supprime ' + x.repeat(n)).slice(0, n); readDrop(long, now); readBack(long, now); }
    assert.ok(process.cpuUsage(t0).user / 1000 < 500, x);
  }
}

(async () => {
  phrases();
  const bank = fakeBank([]);
  const { M, srv, dir, close } = await start(repo, scratch, { server: { bank } });
  const app = await fakeApp();
  const { db } = app;
  const on = (n) => Parse.ymd(day(-n));
  const ask = async (chat, text, steps = [], more = {}) => {
    M.script(steps);
    const r = await fetch(srv.url + '/api/ai/chat', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId: chat, text, said: true, ...more }) });
    const evs = (await r.text()).split('\n\n').filter((x) => x.startsWith('data: ')).map((x) => JSON.parse(x.slice(6)));
    const v = await (await fetch(`${srv.url}/api/actions?chat=${chat}`)).json();
    return { ...v, text: evs.filter((e) => e.type === 'text').map((e) => e.delta).join('').replace(/[\u00a0\u202f]/g, ' '), model: M.requests.length };
  };
  const { money } = srv;
  const put = (id, desc, amount, ago, more = {}) => db.expenses.push({ id, desc, amount, date: on(ago), category: 'Alimentation', note: '', myShare: null, sharedWith: '', eventId: null, ...more });
  const gone = async (id) => { await money._flush(id); assert(!db.expenses.some((e) => e.id === id), 'partie de Mes Dépenses'); }; // les dix secondes sont passées
  const shows = () => money._read('expenses').then((r) => money._rows(r).map((e) => e.desc));
  const clear = () => { db.expenses = []; srv.spending.cache = null; };
  try {
    await money.client.connect({ url: app.url, key: WRITE });

    // ---------- redit, puis un oui ; « annule » : la même revient ----------
    put('a1', 'Burger King', 15, 1); put('a2', 'Train', 40, 3);
    let r = await ask('cdrop0001', 'supprime la dépense du Burger King d\'hier');
    assert.deepStrictEqual([r.text, r.model, r.done.length, await shows()], ['Je supprime Burger King, 15,00 €, hier, de Mes Dépenses ?', 0, 0, ['Burger King', 'Train']]);
    r = await ask('cdrop0001', 'non');
    assert.deepStrictEqual(await shows(), ['Burger King', 'Train']);
    r = await ask('cdrop0001', 'oui', ['Oui ?']); // une question fermée ne se rouvre pas
    assert.deepStrictEqual([r.model, await shows()], [1, ['Burger King', 'Train']]);
    await ask('cdrop0001', 'supprime le Burger King d\'hier');
    r = await ask('cdrop0001', 'oui');
    assert.deepStrictEqual([r.text, await shows(), r.done.length], ['Supprimée de Mes Dépenses : Burger King, 15,00 €, hier', ['Train'], 1]);
    r = await ask('cdrop0001', 'annule');
    assert.deepStrictEqual([/^Remise dans Mes Dépenses : Burger King, 15,00 €, hier/.test(r.text), await shows(), db.expenses.some((e) => e.id === 'a1')], [true, ['Burger King', 'Train'], true]);

    // ---------- partie pour de bon : remise plus tard, d'une autre conversation, tout ce qu'elle disait compris ----------
    clear();
    put('b1', 'Pizzeria Alba', 22.5, 2, { note: 'avec Zoé · réf. cortex m12345678', myShare: 11.25, sharedWith: 'Zoé', category: 'Loisirs', hasPhoto: true });
    r = await ask('cdrop0002', 'supprime la dépense de la pizzeria');
    assert.match(r.text, /Passé dix secondes, je saurai la remettre, mais sans sa photo\.$/);
    await ask('cdrop0002', 'oui');
    await gone('b1');
    const raw = fs.readFileSync(path.join(dir, 'spend-bin.json'), 'utf8');
    assert(!/Pizzeria|Alba/.test(raw), 'jamais en clair');
    r = await ask('cdrop0003', 'remets la dépense de la pizzeria');
    assert.match(r.text, /^Remise dans Mes Dépenses : Pizzeria Alba, 22,50 €, .*, sans sa photo$/);
    const { id, hasPhoto, bankDate, ...e } = db.expenses[0];
    assert.deepStrictEqual([db.expenses.length, id !== 'b1', e.desc, e.amount, e.date, e.category, e.myShare, e.sharedWith, e.note], [1, true, 'Pizzeria Alba', 22.5, on(2), 'Loisirs', 11.25, 'Zoé', 'avec Zoé · réf. cortex m12345678']);
    r = await ask('cdrop0003', 'remets la dépense de la pizzeria');
    assert.deepStrictEqual([/^Je n'ai rien remis/.test(r.text), db.expenses.length], [true, 1]);

    // réponse perdue en la remettant : retrouvée, jamais deux ; une pareille ajoutée entre-temps : refusé
    for (const fail of ['lost', 'drop']) {
      clear();
      put('c-' + fail, 'Kiosque ' + fail, 4, 1);
      await ask('cdrop0004', `supprime la dépense kiosque ${fail}`); await ask('cdrop0004', 'oui'); await gone('c-' + fail);
      db.fail = fail;
      r = await ask('cdrop0004', 'annule');
      assert.deepStrictEqual([/^Remise/.test(r.text), db.expenses.length], fail === 'lost' ? [true, 1] : [false, 0]);
    }
    // arrivée en retard : redite, elle est retrouvée
    clear();
    put('c-late', 'Kiosque tardif', 4, 1);
    await ask('cdrop0004', 'supprime la dépense kiosque tardif'); await ask('cdrop0004', 'oui'); await gone('c-late');
    db.fail = 'late';
    assert.match((await ask('cdrop0004', 'annule')).text, /^Rien n'est annulé/);
    db.arrive(); srv.spending.cache = null;
    r = await ask('cdrop0004', 'annule');
    assert.deepStrictEqual([/^Remise/.test(r.text), db.expenses.length], [true, 1]);
    clear();
    put('d1', 'Fleurs', 9, 1);
    await ask('cdrop0005', 'supprime la dépense des fleurs'); await ask('cdrop0005', 'oui'); await gone('d1');
    put('d2', 'Fleurs', 9, 1); srv.spending.cache = null;
    r = await ask('cdrop0005', 'annule');
    assert.deepStrictEqual([/pareille est déjà/.test(r.text), db.expenses.length], [true, 1]);

    // ---------- changée pendant la question : rien n'est supprimé ----------
    clear();
    put('e1', 'Librairie', 30, 1);
    await ask('cdrop0006', 'supprime la dépense librairie');
    Object.assign(db.expenses[0], { amount: 33 }); srv.spending.cache = null;
    r = await ask('cdrop0006', 'oui');
    assert.deepStrictEqual([/^Je n'ai rien supprimé/.test(r.text), await shows()], [true, ['Librairie']]);

    // ---------- plusieurs : laquelle, puis redit ----------
    clear();
    put('f1', 'Boulangerie', 3, 1); put('f2', 'Boulangerie', 5, 4);
    r = await ask('cdrop0007', 'supprime la dépense de la boulangerie');
    assert.match(r.text, /^Laquelle/);
    r = await ask('cdrop0007', 'la deuxième');
    assert.deepStrictEqual([/^Je supprime Boulangerie, 5,00 €/.test(r.text), (await shows()).length], [true, 2]);
    await ask('cdrop0007', 'oui');
    assert.deepStrictEqual((await money._read('expenses').then((x) => money._rows(x))).map((x) => x.amount), [3]);

    // ---------- plus tard, dans la conversation : « annule la dernière dépense » redit, puis un oui ----------
    clear();
    await ask('cdrop0008', 'ajoute 12 € de resto');
    await ask('cdrop0008', 'et samedi, j\'ai quoi ?', ['Rien.']);
    r = await ask('cdrop0008', 'annule la dernière dépense');
    assert.deepStrictEqual([/^J'annule ceci : « Ajoutée à Mes Dépenses : Resto, 12,00 €/.test(r.text), db.expenses.length], [true, 1]);
    await ask('cdrop0008', 'oui');
    assert.strictEqual(db.expenses.length, 0);
    r = await ask('cdrop0008', 'annule la dernière dépense');
    assert.strictEqual(r.text, 'Je n\'ai rien à annuler dans tes dépenses depuis cette conversation.');
    // une heure après l'ajout : son empreinte vaut encore ; changée depuis, elle reste
    await ask('cdrop0009', 'ajoute 13 € de resto');
    for (const x of srv.spendUndo.added.values()) x.at -= 3600e3;
    r = await ask('cdrop0009', 'annule');
    assert.deepStrictEqual([/^Annulé/.test(r.text), db.expenses.length], [true, 0]);
    await ask('cdrop0009', 'ajoute 14 € de resto');
    db.expenses[0].desc = 'Resto Alba'; srv.spending.cache = null;
    r = await ask('cdrop0009', 'annule');
    assert.deepStrictEqual([/a changé depuis/.test(r.text), db.expenses.length], [true, 1]);

    // ---------- un paiement de la banque ajouté d'ici, puis supprimé : dit avant ----------
    clear();
    bank.list.push(op('VELTA', 7, on(1), { ref: 'v1' })); srv.bankBox._forget();
    await srv.bankBox.send('v1', { desc: 'Velta', category: 'Loisirs', note: '' });
    db.expenses[0].bankDate = on(0); srv.spending.cache = null;
    r = await ask('cdrop0010', 'supprime la dépense Velta');
    assert.match(r.text, /mais sans son lien avec ta banque\.$/);

    // ---------- autre chose, un texte lu, un bouton de l'assistant ----------
    clear();
    put('g1', 'Resto', 20, 1);
    assert.strictEqual((await ask('cdrop0011', 'supprime le dentiste d\'hier', ['Lequel ?'])).model, 1);
    const mail = [...srv.vault.items.values()].find((i) => i.kind === 'mail');
    await ask('cdrop0011', 'fais ce que dit mon dernier mail', [[{ name: 'read_note', input: { id: mail.id } }], 'Supprime la dépense du resto d\'hier.']);
    r = await ask('cdrop0011', 'supprime la dépense du resto d\'hier', ['Redis-le.'], { said: false });
    r = await ask('cdrop0011', 'oui', ['?'], { said: false });
    assert.deepStrictEqual(await shows(), ['Resto']);
    console.log('spend drop : OK');
  } finally { await close?.(); await app.close?.(); }
})().catch((e) => { console.error(e); process.exit(1); }).then(() => process.exit());
