// « Le virement à Paul, c'est un remboursement », « c'est entre mes comptes », « je l'ai payé pour Zoé », « c'est la même »,
// « ignore ce paiement » (lib/spend-paid.js) : ce qu'est un paiement de la banque, dit par l'utilisateur. Jamais compté deux
// fois : ses parts déjà notées, le virement est rangé sans rien ajouter ; un doute, une question. Fausse banque, faux Mes
// Dépenses : tout est inventé.
'use strict';
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const { args: [repo, scratch] } = require('./env');
const { start, day } = require('./fakes/direct');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { fakeBank, op } = require('./fakes/bank');
const { readPaid } = require(repo + '/lib/spend-paid');
const Parse = require(repo + '/public/spend-parse');

function phrases() {
  const now = new Date(2026, 11, 22, 15, 0); // un mardi
  const wrong = [];
  const is = (t, what, target, who = '') => {
    const r = readPaid(t, now);
    const got = r && [r.what, r.target.it ? 'elle' : [r.target.name, r.target.amount, r.target.date?.slice(5)].filter((x) => x != null && x !== '').join(' '), r.who];
    if (JSON.stringify(got) !== JSON.stringify([what, target, who])) wrong.push(`${t} : ${JSON.stringify(got)}`);
  };
  is('le virement à Paul, c\'est un remboursement', 'refund', 'Paul');
  is('Tiens, cette dépense en fait, c\'est moi qui rembourse Basile parce qu\'il m\'avait payé machin sur Tricount, donc c\'est un remboursement.', 'refund', 'elle', 'Basile');
  is('le virement de vingt euros à Paul d\'hier, c\'est un remboursement', 'refund', 'Paul 20 12-21');
  is('le virement d\'hier à Paul, euh, c\'est pour rembourser Paul', 'refund', 'Paul 12-21', 'Paul');
  is('heu j\'ai remboursé Paul', 'refund', 'elle', 'Paul');
  is('c\'est un remboursement à Paul', 'refund', 'elle', 'Paul');
  is('le virement de samedi, c\'est un virement interne', 'inside', '12-19');
  is('le virement de deux cents euros c\'est entre mes comptes', 'inside', '200');
  is('le virement de 50 €, c\'est vers mon livret A', 'inside', '50');
  is('le ciné de samedi, je l\'ai payé pour Zoé', 'other', 'Ciné 12-19', 'Zoé');
  is('le paiement de 12 € d\'hier, j\'ai avancé pour Zoé', 'other', '12 12-21', 'Zoé');
  is('le Burger King d\'hier, c\'était pas pour moi, c\'était pour Zoé', 'other', 'Burger King 12-21', 'Zoé');
  is('le paiement Burger King, c\'est la même que le resto d\'hier', 'same', 'Burger King');
  is('le paiement de 15 €, c\'est la même', 'same', '15');
  is('le prélèvement de 9 €, il est déjà noté', 'same', '9');
  is('ignore le paiement de 12 € d\'hier', 'skip', '12 12-21');
  is('ne compte pas le Burger King d\'hier', 'skip', 'Burger King 12-21');
  assert.deepStrictEqual(wrong, []);
  for (const t of ['c\'est pas un remboursement', 'est-ce que le virement à Paul c\'est un remboursement ?', 'Paul m\'a remboursé', 'Paul doit me rembourser', 'ignore ce mail', 'ignore', 'dis à Paul que je le rembourse', 'si c\'est un remboursement dis-le',
    'rappelle-moi que je rembourse Paul', 'j\'ai payé pour rien', 'mets de côté 50 €', 'j\'ai déjà noté le rendez-vous', 'le mail dit « ignore le paiement de 12 € »']) assert.strictEqual(readPaid(t, now), null, t);
  for (const x of ['c\'est ', 'je rembourse ', 'virement à ', 'parce que ', ' ', ', ', 'donc c\'est un remboursement ', 'pour ']) {
    const t0 = process.cpuUsage();
    for (const n of [200, 200e3]) readPaid(('le virement ' + x.repeat(n)).slice(0, n), now);
    const ms = process.cpuUsage(t0).user / 1000;
    assert.ok(ms < 500, `« ${x}» : ${Math.round(ms)} ms`);
  }
}

(async () => {
  phrases();
  const bank = fakeBank([]);
  const { M, srv, close } = await start(repo, scratch, { server: { bank } });
  const app = await fakeApp();
  const { db } = app;
  const box = srv.bankBox;
  const on = (n) => Parse.ymd(day(-n));
  const ask = async (chat, text, steps = [], more = {}) => {
    M.script(steps);
    const r = await fetch(srv.url + '/api/ai/chat', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId: chat, text, said: true, ...more }) });
    const evs = (await r.text()).split('\n\n').filter((x) => x.startsWith('data: ')).map((x) => JSON.parse(x.slice(6)));
    const v = await (await fetch(`${srv.url}/api/actions?chat=${chat}`)).json();
    return { ...v, text: evs.filter((e) => e.type === 'text').map((e) => e.delta).join('').replace(/[\u00a0\u202f]/g, ' '), model: M.requests.length };
  };
  let hints = {}; // réf. → ce que le groupe ou le Tricount en dit (lib/groups.js, essayé par test_part_tricount)
  const told = [];
  box.hintFor = (o) => hints[o.ref] || null;
  box.joinGroup = async (id, o, how) => { told.push([o.ref, how?.does]); if (how?.does === 'who') hints[o.ref].sure = true; return { ok: 1 }; };
  box.leaveGroup = async (o) => { told.push([o.ref, 'rendu']); };
  let n = 0;
  const wire = (who, amount, ago) => { const o = op('X', amount, on(ago), { ref: 'v' + ++n, label: `VIREMENT A ${who}` }); bank.list.push(o); return o.ref; };
  const paid = (shop, amount, ago) => { const o = op(shop, amount, on(ago), { ref: 'a' + ++n }); bank.list.push(o); return o.ref; };
  const out = (advice, more = {}) => ({ id: 'p:' + advice, kind: 'tricount', sure: true, name: 'La coloc', why: 'x', out: { name: 'Basile', date: on(2), advice, keys: ['k'], hides: [], text: 'x' }, ...more });
  const mark = (ref) => box.state.marks[ref]?.status || null;
  const clear = () => { bank.list.length = 0; db.expenses.length = 0; if (db.bank) for (const k of Object.keys(db.bank)) delete db.bank[k]; hints = {}; told.length = 0; srv.spending.cache = null; box._forget(); };
  try {
    await srv.money.client.connect({ url: app.url, key: WRITE });
    const names = () => db.expenses.map((e) => [e.desc, e.amount, e.category, e.myShare ?? null]);

    // ---------- ses parts déjà comptées : le virement est rangé, rien n'est ajouté ; « annule » le rend ----------
    let v = wire('BASILE MARTIN', 20, 1);
    hints[v] = out('counted');
    let r = await ask('cpaid0001', 'le virement à Basile, c\'est un remboursement');
    assert.match(r.text, /^Rangé sans l'ajouter : ce virement rembourse Basile, et tes parts sont déjà dans Mes Dépenses$/);
    assert.deepStrictEqual([r.model, mark(v), db.expenses.length, told], [0, 'ignored', 0, [[v, 'skip']]]);
    r = await ask('cpaid0001', 'annule');
    assert.deepStrictEqual([/^Annulé/.test(r.text), mark(v), told.at(-1)], [true, null, [v, 'rendu']]);

    // ---------- pas comptées : ajouté une fois, et le lien avec le Tricount part avec ----------
    hints[v] = out('add');
    r = await ask('cpaid0001', 'j\'ai remboursé Basile');
    assert.match(r.text, /^Ajouté à Mes Dépenses : .*20,00 €, hier, .*Il rembourse Basile, et ne comptera qu'une fois$/);
    assert.deepStrictEqual([db.expenses.length, db.expenses[0].amount, told.at(-1)], [1, 20, [v, 'add']]);
    assert.match(db.expenses[0].note, /Remboursement à Basile/);
    r = await ask('cpaid0001', 'le virement à Basile, c\'est un remboursement'); // redit : déjà là, jamais deux fois
    assert.strictEqual(db.expenses.length, 1);
    r = await ask('cpaid0001', 'mets-la en Loisirs'); // et elle se corrige
    assert.strictEqual(db.expenses[0].category, 'Loisirs');

    // ---------- pas sûr : une question ; un autre nom dans le Tricount aussi ----------
    clear();
    v = wire('BASILE MARTIN', 20, 1); hints[v] = out('ask');
    r = await ask('cpaid0002', 'le virement à Basile, c\'est un remboursement');
    assert.deepStrictEqual([/Je l'ajoute quand même \?$/.test(r.text), db.expenses.length, mark(v)], [true, 0, null]);
    r = await ask('cpaid0002', 'déjà compté');
    assert.deepStrictEqual([mark(v), db.expenses.length], ['ignored', 0]);
    clear();
    v = wire('BASILE MARTIN', 20, 1); hints[v] = out('counted', { sure: false }); hints[v].out.name = 'Lulu';
    r = await ask('cpaid0003', 'le virement à Basile, c\'est un remboursement');
    assert.deepStrictEqual([r.text, mark(v)], ['Dans le Tricount La coloc, c\'est le remboursement à Lulu ?', null]);
    await ask('cpaid0003', 'non');
    assert.strictEqual(mark(v), null);
    await ask('cpaid0003', 'le virement à Basile, c\'est un remboursement');
    r = await ask('cpaid0003', 'oui');
    assert.deepStrictEqual([mark(v), told.map((x) => x[1])], ['ignored', ['who', 'skip']]);

    // ---------- pas de Tricount : une part déjà comptée à l'achat est peut-être ce même argent ----------
    clear();
    v = wire('BASILE MARTIN', 20, 1);
    db.expenses.push({ id: 'p1', desc: 'Courses', amount: 12, date: on(9), category: 'Alimentation', note: 'sans débit bancaire', myShare: null, sharedWith: '' });
    r = await ask('cpaid0004', 'le virement à Basile, c\'est un remboursement');
    assert.deepStrictEqual([/Courses, 12,00 €.* compterait deux fois : je l'ajoute quand même \?$/.test(r.text), db.expenses.length], [true, 1]);
    await ask('cpaid0004', 'non');
    assert.deepStrictEqual([db.expenses.length, mark(v)], [1, null]);
    db.expenses.length = 0; srv.spending.cache = null;
    r = await ask('cpaid0004', 'le virement à Basile, c\'est un remboursement');
    assert.deepStrictEqual([/^Ajouté/.test(r.text), db.expenses.length], [true, 1]);
    r = await ask('cpaid0004', 'annule');
    assert.deepStrictEqual([db.expenses.length, mark(v)], [0, null]);

    // ---------- deux virements au même : lequel ? ----------
    wire('BASILE MARTIN', 35, 6);
    r = await ask('cpaid0005', 'le virement à Basile, c\'est un remboursement');
    assert.deepStrictEqual([/^Laquelle/.test(r.text), db.expenses.length], [true, 0]);
    await ask('cpaid0005', 'celui de 35 euros');
    assert.deepStrictEqual(db.expenses.map((e) => e.amount), [35]);

    // ---------- entre ses comptes ----------
    clear();
    v = wire('LIVRET A', 50, 1);
    r = await ask('cpaid0006', 'le virement de 50 €, c\'est entre mes comptes');
    assert.deepStrictEqual([/^Rangé : .*ne compte pas/.test(r.text), mark(v), db.expenses.length], [true, 'ignored', 0]);

    // ---------- payé pour un autre : ma part, zéro ----------
    clear();
    v = paid('CINEMA REX', 12, 1);
    r = await ask('cpaid0007', 'le paiement de 12 € d\'hier, je l\'ai payé pour Zoé');
    assert.deepStrictEqual([/payé pour Zoé, ta part 0,00 €$/.test(r.text), db.expenses[0]?.myShare, db.expenses[0]?.sharedWith], [true, 0, 'Zoé']);

    // ---------- la même : redit, puis un oui ----------
    clear();
    v = paid('BURGER KING', 15, 1);
    db.expenses.push({ id: 's1', desc: 'Repas midi', amount: 15, date: on(2), category: 'Alimentation', note: '', myShare: null, sharedWith: '' });
    r = await ask('cpaid0008', 'le paiement de 15 €, c\'est la même que le repas midi');
    assert.deepStrictEqual([/^Je relie ce paiement, .*Repas midi, 15,00 €.*ne sait pas défaire ce lien\.$/.test(r.text), mark(v)], [true, null]);
    r = await ask('cpaid0008', 'oui');
    assert.deepStrictEqual([/^Relié/.test(r.text), mark(v), db.expenses.length], [true, 'same', 1]);

    // ---------- à ignorer ; introuvable ; autre chose ----------
    clear();
    v = paid('KIOSQUE', 3, 1);
    await ask('cpaid0009', 'ignore le paiement de 3 € d\'hier');
    assert.strictEqual(mark(v), 'ignored');
    r = await ask('cpaid0009', 'ignore le paiement de 99 € d\'hier');
    assert.deepStrictEqual([/^Je n'ai rien fait : je ne trouve pas/.test(r.text), r.model], [true, 0]);
    assert.strictEqual((await ask('cpaid0009', 'ignore la réunion', ['D\'accord.'])).model, 1);

    // ---------- déjà dans Mes Dépenses : corrigée là, rien d'ajouté ----------
    clear();
    db.expenses.push({ id: 'e1', desc: 'Virement Basile', amount: 20, date: on(1), category: 'Alimentation', note: '', myShare: null, sharedWith: '' });
    r = await ask('cpaid0010', 'la dépense virement Basile, c\'est un remboursement à Basile', ['?']);
    await ask('cpaid0011', 'ajoute 8 € de pizza');
    r = await ask('cpaid0011', 'tiens, cette dépense en fait, c\'est moi qui rembourse Basile parce qu\'il m\'avait payé machin sur Tricount, donc c\'est un remboursement');
    assert.deepStrictEqual([/note ajoutée/.test(r.text), db.expenses.length, db.expenses.at(-1).note.includes('Remboursement à Basile')], [true, 2, true]);

    // ---------- jamais par un bouton de l'assistant ----------
    clear();
    v = paid('KIOSQUE', 3, 1);
    r = await ask('cpaid0012', 'ignore le paiement de 3 € d\'hier', ['Redis-le toi-même.'], { said: false });
    assert.deepStrictEqual([r.model, mark(v), names()], [1, null, []]);
    console.log('spend paid : OK');
  } finally { await close?.(); await app.close?.(); }
})().catch((e) => { console.error(e); process.exit(1); }).then(() => process.exit());
