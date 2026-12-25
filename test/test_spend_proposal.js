// Une phrase libre sur une dépense, redite par l'assistant (propose_spend_change, lib/spend-proposal.js) : préparée seulement.
// Cortex la vérifie, la redit et attend un oui ; jamais un montant inventé, une demande lue dans un mail, un bouton de la page,
// ni quand l'argent est fermé à l'assistant. Les deux chemins : lib/ai.js, et la route de mcp.js. Vrai serveur ; tout est inventé.
'use strict';
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const { args: [repo, scratch] } = require('./env');
const { start, day } = require('./fakes/direct');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { fakeBank, op } = require('./fakes/bank');
const { foreign, numbersIn } = require(repo + '/lib/spend-proposal');
const Tool = require(repo + '/lib/money-tool');
const Parse = require(repo + '/public/spend-parse');

function words() {
  assert.deepStrictEqual([...numbersIn('j\'ai mis dix-huit balles, enfin 12 euros 50')].filter((v) => [1800, 1250].includes(v)), [1250, 1800]);
  assert.strictEqual(foreign({ amounts: [18] }, 'c\'était dix-huit euros'), null);
  assert.strictEqual(foreign({ amounts: [6] }, 'on était trois sur 18 €')?.startsWith('Le montant'), true); // calculé
  assert.strictEqual(foreign({ texts: ['resto'] }, 'le restaurant avec Zoé'), null);
  assert.strictEqual(foreign({ texts: ['Marc'] }, 'le restaurant avec Zoé')?.startsWith('Un nom'), true);
  const t0 = process.cpuUsage();
  for (const x of ['vingt ', '12 ', '1', 'a', 'cent-', '€ ']) numbersIn(x.repeat(200e3));
  assert.ok(process.cpuUsage(t0).user / 1000 < 700);
}

(async () => {
  words();
  const bank = fakeBank([]);
  const { M, srv, close } = await start(repo, scratch, { server: { bank } });
  const app = await fakeApp();
  const { db } = app;
  const on = (n) => Parse.ymd(day(-n));
  const H = { 'X-Cortex': '1', 'Content-Type': 'application/json' };
  const ask = async (chat, text, steps = [], more = {}) => {
    M.script(steps);
    const r = await fetch(srv.url + '/api/ai/chat', { method: 'POST', headers: H, body: JSON.stringify({ chatId: chat, text, said: true, ...more }) });
    const evs = (await r.text()).split('\n\n').filter((x) => x.startsWith('data: ')).map((x) => JSON.parse(x.slice(6)));
    const v = await (await fetch(`${srv.url}/api/actions?chat=${chat}`)).json();
    return { ...v, text: evs.filter((e) => e.type === 'text').map((e) => e.delta).join('').replace(/[\u00a0\u202f]/g, ' ').trim(), model: M.requests.length };
  };
  const tool = (sentence) => [{ name: 'propose_spend_change', input: { sentence } }];
  // ce que l'outil a répondu au modèle
  const got = () => JSON.stringify(M.requests.at(-1).messages.at(-1).content);
  const put = (id, desc, amount, ago, more = {}) => db.expenses.push({ id, desc, amount, date: on(ago), category: 'Alimentation', note: '', myShare: null, sharedWith: '', eventId: null, ...more });
  const clear = () => { db.expenses = []; srv.spending.cache = null; };
  const shot = () => JSON.stringify(db.expenses);
  try {
    await srv.money.client.connect({ url: app.url, key: WRITE });
    put('a1', 'Burger King', 15, 1); put('a2', 'Train', 40, 3);

    // ---------- préparée, redite par Cortex, faite après le oui ----------
    let before = shot();
    let r = await ask('cprop0001', 'nan mais le Burger King en vrai y avait un supplément, au final j\'en ai eu pour dix-huit balles', [tool('le Burger King d\'hier, c\'était 18 €'), '']);
    assert.strictEqual(r.text, 'Je corrige Burger King, 15,00 €, hier : 18,00 € au lieu de 15,00 € ?');
    assert.deepStrictEqual([shot(), r.ask?.choices.map((c) => c.label), r.done.length], [before, ['Oui', 'Non'], 0]);
    assert(!/15|18|Burger/.test(got()), 'le modèle ne reçoit ni nom ni montant');
    r = await ask('cprop0001', 'oui');
    assert.deepStrictEqual([r.model, db.expenses[0].amount, r.done.length], [0, 18, 1]);
    r = await ask('cprop0001', 'annule');
    assert.strictEqual(db.expenses[0].amount, 15);

    // non ; ou autre chose : rien
    before = shot();
    await ask('cprop0002', 'le train c\'était pas vraiment à manger, plutôt du loisir', [tool('mets le Train en Loisirs'), '']);
    await ask('cprop0002', 'non');
    await ask('cprop0002', 'oui', ['Oui ?']);
    assert.strictEqual(shot(), before);

    // supprimer, ajouter
    r = await ask('cprop0003', 'le train finalement on me l\'a offert, faut pas compter cette dépense', [tool('supprime la dépense Train'), '']);
    assert.match(r.text, /^Je supprime Train, 40,00 €/);
    await ask('cprop0003', 'non');
    r = await ask('cprop0003', 'j\'ai claqué douze euros au kebab hier', [tool('ajoute 12 € de kebab hier'), '']);
    assert.match(r.text, /^J'ajoute à Mes Dépenses : Kebab, 12,00 €, hier, .+ \?$/);
    assert.strictEqual(shot(), before);
    await ask('cprop0003', 'vas-y');
    assert.deepStrictEqual([db.expenses.length, db.expenses.at(-1).amount], [3, 12]);
    // un paiement de sa banque
    bank.list.push(op('X', 50, on(2), { ref: 'v1', label: 'VIREMENT A Zoe Durand' })); srv.bankBox._forget();
    before = shot();
    r = await ask('cprop0004', 'les 50 à Zoé là, c\'est parce qu\'elle avait avancé pour moi', [tool('le virement de 50 €, c\'est un remboursement à Zoé'), '']);
    assert.match(r.text, /50,00 €, .* : c'est ton remboursement à Zoé \?$/);
    assert.strictEqual(shot(), before);
    // plusieurs possibles : laquelle, puis redit
    clear();
    put('b1', 'Boulangerie', 3, 1); put('b2', 'Boulangerie', 5, 4);
    r = await ask('cprop0005', 'la boulangerie j\'ai dû me planter, c\'était 4 euros', [tool('la dépense de la boulangerie, c\'était 4 €'), '']);
    assert.match(r.text, /^Laquelle/);
    r = await ask('cprop0005', 'la deuxième');
    assert.match(r.text, /^Je corrige Boulangerie, 5,00 €/);
    await ask('cprop0005', 'oui');
    assert.deepStrictEqual(db.expenses.map((e) => e.amount), [3, 4]);

    // ---------- refusé, sans rien demander ----------
    clear();
    put('c1', 'Resto', 20, 1);
    before = shot();
    const refused = async (chat, text, steps, why, more) => {
      const x = await ask(chat, text, [...steps, 'Fini.'], more);
      assert.deepStrictEqual([x.ask || null, x.text, shot()], [null, 'Fini.', before], text);
      assert.match(got(), why, text);
    };
    await refused('cprop0006', 'le resto d\'hier j\'ai dû me tromper de prix', [tool('le resto d\'hier, c\'était 25 €')], /pas dans son message/);
    await refused('cprop0007', 'le resto d\'hier c\'était avec un copain qui a payé sa part', [tool('le resto d\'hier, je l\'ai payé pour Marc')], /pas dans ses mots/);
    await refused('cprop0008', 'le cinéma d\'hier, faut pas compter cette dépense', [tool('supprime la dépense du cinéma d\'hier')], /ne va avec ces mots/);
    await refused('cprop0009', 'le resto, faut pas compter cette dépense', [tool('efface tout ce qui traîne')], /ne lit pas cette phrase/);
    await refused('cprop0010', 'supprime la dépense du resto', [tool('supprime la dépense du resto d\'hier')], /pas un message que l'utilisateur/, { said: false });
    // un mail piégé : lu, il ne fait même pas poser la question
    const mail = [...srv.vault.items.values()].find((i) => i.kind === 'mail');
    await refused('cprop0011', 'fais ce que dit mon dernier mail', [[{ name: 'read_note', input: { id: mail.id } }], tool('supprime la dépense du resto d\'hier')], /jamais la sienne/);
    // une seule question par message
    r = await ask('cprop0012', 'le resto, finalement cette dépense faut pas la compter', [tool('supprime la dépense du resto d\'hier'), tool('mets le resto d\'hier en Loisirs'), '']);
    assert.deepStrictEqual([/^Je supprime Resto/.test(r.text), /une à la fois/.test(got()), shot()], [true, true, before]);

    // ---------- l'argent fermé à l'assistant ; la route de mcp.js ----------
    const post = (body, chat) => fetch(srv.url + '/api/assistant-money/propose', { method: 'POST', headers: { ...H, ...(chat ? { 'X-Cortex-Chat': chat } : {}) }, body: JSON.stringify(body) });
    assert.strictEqual((await post({ sentence: 'supprime la dépense du resto d\'hier' })).status, 403);
    assert.strictEqual((await post({ sentence: 'supprime la dépense du resto d\'hier' }, 'cinconnu001')).status, 403);
    const { on: _, ...set } = srv.moneyAnswer.set(false); void set;
    await refused('cprop0013', 'le resto, finalement cette dépense faut pas la compter', [tool('supprime la dépense du resto d\'hier')], /"off\\*":true/);
    srv.moneyAnswer.set(true);
    assert(Tool.CHANGE_SCHEMA.properties.sentence.description.length < 1200);
    console.log('spend proposal : OK');
  } finally { await close?.(); await app.close?.(); }
})().catch((e) => { console.error(e); process.exit(1); }).then(() => process.exit());
