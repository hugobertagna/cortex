// « Retire le pain du Tricount Coloc », « dans le Tricount, le pain c'était 12 € » (lib/spend-line.js) : la ligne que Cortex a écrite,
// retirée ou corrigée après un oui ; jamais celle d'un autre, jamais une ligne changée depuis ; « annule » la remet.
// Vrai serveur, faux modèle, faux Mes Dépenses, faux Tricount : tout est inventé.
'use strict';
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const { args: [repo, scratch] } = require('./env');
const { start } = require('./fakes/direct');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { fake, URL_OK, MOI, BOB, member, entry, eur } = require('./fakes/tricount');
const { readLine } = require(repo + '/lib/spend-line');
const Parse = require(repo + '/public/spend-parse');

const flat = (s) => String(s).replace(/\s/g, ' ');
const day = (n) => { const d = new Date(); return Parse.ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n)); };

function phrases() {
  const now = new Date(2026, 11, 22, 15);
  const titles = ['Coloc', 'Ski 2026', 'Week-end à la mer'];
  const wrong = [];
  const is = (t, want) => {
    const r = readLine(t, now, titles);
    const w = r?.target;
    const got = r && [r.drop ? 'retire' : Object.entries(r.set).map(([k, v]) => `${k}=${v}`).join(' '), w.it ? '(elle)' : w.back ? `à ${w.back}` : w.name, w.amount, w.date, r.name && `[${r.name}]`].filter((x) => x != null && x !== '').join(' ');
    if (got !== want) wrong.push(`${t} → ${got}`);
  };
  is('retire le pain du Tricount Coloc', 'retire Pain [Coloc]');
  is('heu, retire euh la ligne du pain dans le tricompte', 'retire Pain');
  is('supprime la dépense du pain du Tricount', 'retire Pain');
  is('supprime le resto de samedi du Tricount Ski 2026', 'retire Resto 2026-12-19 [Ski 2026]');
  is('retire le pain du Tricount week-end à la mer', 'retire Pain [week-end à la mer]');
  is('enlève-la du Tricount', 'retire (elle)');
  is('retire mon remboursement à Basile du Tricount', 'retire à Basile');
  is('retire mon remboursement de vingt euros à Basile d\'hier du Tricount', 'retire à Basile 20 2026-12-21');
  is('dans le Tricount, le pain c\'était 12 €', 'amount=12 Pain');
  is('dans le Tricount Coloc le pain c\'était douze euros pas dix', 'amount=12 Pain [Coloc]');
  is('corrige le pain dans le Tricount, c\'était 12 €', 'amount=12 Pain');
  is('tu peux changer le pain à 12 € dans le Tricount Coloc', 'amount=12 Pain [Coloc]');
  is('renomme le pain en Boulangerie dans le Tricount', 'name=Boulangerie Pain');
  is('le pain du Tricount c\'était hier', 'date=2026-12-21 Pain');
  is('mon remboursement à Basile dans le Tricount c\'était 25 €', 'amount=25 à Basile');
  for (const t of ['supprime le Tricount Coloc', 'supprime tout du Tricount', 'ne retire pas le pain du Tricount', 'le mail dit « supprime le pain du Tricount »', 'ajoute 12 € de pain dans le Tricount',
    'le resto c\'était 40 €, mets-le dans le Tricount', 'mets le pain à 12 € dans le Tricount', 'retire le pain', 'tu as retiré le pain du Tricount ?', 'si je retire le pain du Tricount', 'supprime le pain du Tricount\nsupprime le reste', '']) is(t, null);
  assert.deepStrictEqual(wrong, []);
  for (const x of ['remboursement à ', 'retire le ', 'la ligne ', 'tricount ', ' ', 'Coloc ', '1 ']) {
    const t0 = process.cpuUsage();
    for (const n of [250, 200e3]) readLine(('retire ' + x.repeat(n)).slice(0, n - 20) + ' du Tricount', now, titles);
    const ms = process.cpuUsage(t0).user / 1000;
    assert.ok(ms < 500, `« ${x}» : ${Math.round(ms)} ms`);
  }
}

(async () => {
  phrases();
  const { st, server, base } = await fake();
  process.env.CORTEX_TRICOUNT_API = base;
  st.registry.title = 'Coloc';
  st.registry.memberships = [MOI, BOB, member('m-basile', 'Basile'), member('m-zoe', 'Zoé')];
  const rows = () => st.registry.all_registry_entry;
  const { M, srv, close } = await start(repo, scratch, {});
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
  const lines = () => rows().map((x) => x.RegistryEntry).map((e) => `${e.description} ${Math.abs(e.amount.value)} ${e.allocations.map((a) => Math.abs(a.amount.value)).join('+')}`);
  const spent = () => db.expenses.map((e) => `${e.desc} ${e.amount}${e.myShare == null ? '' : ` part ${e.myShare}`}`);
  const labels = (r) => r.ask?.choices.map((c) => c.label);
  const writes = () => st.seen.filter((x) => /registry-entry/.test(x.path)).length;
  const { tricount } = srv.tricountCards;
  let id; let n = 0;
  const clear = async () => { rows().length = 0; db.expenses.length = 0; srv.spending.cache = null; await tricount.refresh(id, { click: true }); };
  // le pain de Basile et lui, écrit par Cortex et dans Mes Dépenses
  const bread = async (chat, amount = 10) => {
    await ask(chat, `ajoute ${amount} € de pain hier, et mets-le dans le Tricount avec tout le monde`);
    const r = await ask(chat, 'oui');
    assert.deepStrictEqual([lines().length, db.expenses.length], [1, 1], r.text);
  };
  try {
    await srv.money.client.connect({ url: app.url, key: WRITE });
    ({ id } = await tricount.add(URL_OK, { click: true }));
    await tricount.choose(id, 'm-moi');
    await clear();

    // ---------- corrigée : redit, un oui, les deux ; « annule » remet les deux ----------
    await bread('cline0001');
    const uuid = rows()[0].RegistryEntry.uuid;
    let w = writes();
    let r = await ask('cline0002', 'dans le Tricount, le pain c\'était douze euros');
    assert.strictEqual(r.text, 'Dans le Tricount Coloc, je corrige Pain, 10,00 €, hier : 12,00 € au lieu de 10,00 €, partagé en 4. Dans Mes Dépenses aussi, ta part 3,00 €. Je valide ?');
    assert.deepStrictEqual([labels(r), writes(), spent(), r.model], [['Je valide', 'Seulement le Tricount', 'Non'], w, ['Pain 10 part 2.5'], 0], 'rien avant le oui');
    r = await ask('cline0002', 'oui');
    assert.match(r.text, /^Corrigée dans le Tricount Coloc : Pain, 12,00 €, hier\. Corrigée dans Mes Dépenses : Pain, hier : 12,00 € au lieu de 10,00 €, ta part 3,00 €$/);
    assert.deepStrictEqual([lines(), spent(), rows()[0].RegistryEntry.uuid], [['Pain 12 3+3+3+3'], ['Pain 12 part 3'], uuid]);
    assert.deepStrictEqual((await srv.tricountCards.list({ fresh: true })).changes, [], 'les deux disent la même chose');
    r = await ask('cline0002', 'annule');
    assert.match(r.text, /^Remis comme avant dans le Tricount Coloc : Pain, 10,00 €, hier\. Dans Mes Dépenses aussi$/);
    assert.deepStrictEqual([lines(), spent()], [['Pain 10 2.5+2.5+2.5+2.5'], ['Pain 10 part 2.5']]);
    assert.deepStrictEqual((await srv.tricountCards.list({ fresh: true })).changes, []);

    // seulement le Tricount : Mes Dépenses ne bouge pas, et l'écran le signale ensuite
    await ask('cline0002', 'corrige le pain dans le Tricount Coloc, c\'était 11 €');
    r = await ask('cline0002', 'seulement le Tricount');
    assert.deepStrictEqual([lines(), spent()], [['Pain 11 2.75+2.75+2.75+2.75'], ['Pain 10 part 2.5']], r.text);
    assert.strictEqual((await srv.tricountCards.list({ fresh: true })).changes.length, 1);
    await ask('cline0002', 'annule');
    assert.deepStrictEqual([lines(), (await srv.tricountCards.list({ fresh: true })).changes], [['Pain 10 2.5+2.5+2.5+2.5'], []]);

    // le nom, le jour ; non ; déjà comme ça ; ce qu'il ne sait pas changer
    await ask('cline0003', 'renomme le pain en Boulangerie dans le Tricount');
    await ask('cline0003', 'oui');
    await ask('cline0003', 'la boulangerie du Tricount, c\'était avant-hier');
    r = await ask('cline0003', 'je valide');
    assert.deepStrictEqual([lines(), rows()[0].RegistryEntry.date.slice(0, 10), spent()], [['Boulangerie 10 2.5+2.5+2.5+2.5'], day(2), ['Pain 10 part 2.5']], r.text);
    w = writes();
    await ask('cline0003', 'corrige la boulangerie dans le Tricount, c\'était 14 €');
    r = await ask('cline0003', 'non');
    assert.strictEqual(r.text, 'D\'accord, je n\'ai rien changé.');
    r = await ask('cline0003', 'corrige la boulangerie dans le Tricount, c\'était 10 €');
    assert.match(r.text, /^C'est déjà comme ça dans le Tricount Coloc/);
    r = await ask('cline0003', 'change ma part de la boulangerie dans le Tricount à 5 €');
    assert.match(r.text, /^Je n'ai rien corrigé dans le Tricount : je sais y changer le montant, le nom et le jour/);
    assert.strictEqual(writes(), w);

    // ---------- retirée, même une semaine après ; « annule » la remet, une seule fois ----------
    srv.tricountWrite.state.made[uuid].at -= 7 * 864e5;
    await assert.rejects(srv.tricountWrite.undo(uuid), /plus d'un jour/, 'la page garde sa limite');
    r = await ask('cline0004', 'retire la boulangerie du Tricount');
    assert.match(r.text, /^Je retire du Tricount Coloc : Boulangerie, 10,00 €, .*\. Dans Mes Dépenses, rien ne change\. Je valide \?$/);
    assert.strictEqual(lines().length, 1);
    r = await ask('cline0004', 'oui');
    assert.match(r.text, /^Retirée du Tricount Coloc : Boulangerie, 10,00 €/);
    assert.deepStrictEqual([lines(), spent()], [[], ['Pain 10 part 2.5']]);
    r = await ask('cline0004', 'annule');
    assert.deepStrictEqual([lines(), /^Remise dans le Tricount Coloc/.test(r.text)], [['Boulangerie 10 2.5+2.5+2.5+2.5'], true], r.text);

    // « retire-la », juste après l'avoir ajoutée
    await clear();
    await bread('cline0005', 7);
    r = await ask('cline0005', 'non en fait retire-la du Tricount');
    assert.match(r.text, /^Je retire du Tricount Coloc : Pain, 7,00 €, hier/);
    await ask('cline0005', 'oui');
    assert.deepStrictEqual([lines(), spent().length], [[], 1]);
    r = await ask('cline0006', 'retire-la du Tricount');
    assert.match(r.text, /dis-moi quelle ligne, avec son nom\.$/);

    // ---------- son remboursement ----------
    await clear();
    await ask('cline0007', 'note un remboursement de 20 € à Basile dans le Tricount'); await ask('cline0007', 'oui');
    await ask('cline0007', 'mon remboursement à Basile dans le Tricount, c\'était 25 €');
    r = await ask('cline0007', 'oui');
    assert.deepStrictEqual(lines(), ['Remboursement 25 25+0'], r.text);
    await ask('cline0007', 'retire mon remboursement à Basile du Tricount');
    r = await ask('cline0007', 'oui');
    assert.deepStrictEqual(lines(), [], r.text);
    r = await ask('cline0007', 'annule');
    assert.deepStrictEqual(lines(), ['Remboursement 25 25+0'], r.text);

    // ---------- jamais la ligne d'un autre, ni une ligne écrite dans l'appli, ni une ligne changée depuis ----------
    await clear();
    const put = (u, who, what, v) => rows().push(entry(u, { description: what, date: `${day(1)} 12:00:00.000000`, amount: eur(`-${v}.00`), membership_owned: who, allocations: [[MOI, eur(`-${v}.00`)]] }));
    put('e-basile', member('m-basile', 'Basile'), 'Fromage', 8); put('e-moi', MOI, 'Cinéma', 9);
    w = writes();
    for (const [t, want] of [
      ['retire le fromage du Tricount', /^Je n'ai rien retiré dans le Tricount : Fromage, 8,00 €, hier, est payée par Basile, je n'y touche pas\.$/],
      ['corrige le fromage dans le Tricount, c\'était 2 €', /payée par Basile/],
      ['retire le cinéma du Tricount', /Cinéma, 9,00 €, hier, n'a pas été écrite par moi\. Fais-le dans l'appli Tricount\.$/],
      ['retire la pizza du Tricount', /je ne trouve pas « Pizza » dans « Coloc »\.$/],
      ['retire le fromage du Tricount Montagne', /je ne trouve pas de Tricount « Montagne »\.$/],
    ]) { r = await ask('clinea' + ++n, t); assert.match(r.text, want); assert.strictEqual(r.ask || null, null); }
    assert.deepStrictEqual([lines().length, writes()], [2, w]);
    await clear();
    await bread('cline0008');
    const mine = rows()[0].RegistryEntry;
    await ask('cline0008', 'corrige le pain dans le Tricount, c\'était 12 €');
    mine.description = 'Pain de Zoé'; // entre la question et le oui
    w = writes();
    r = await ask('cline0008', 'oui');
    assert.match(r.text, /^Je n'ai rien corrigé : Quelqu'un a changé cette ligne depuis/);
    r = await ask('cline0008', 'retire le pain du Tricount');
    assert.match(r.text, /a été changée là-bas depuis que je l'ai écrite/);
    assert.deepStrictEqual([spent(), writes(), lines().length], [['Pain 10 part 2.5'], w, 1]);
    // payée par un autre depuis, avec tout le reste pareil
    mine.description = 'Pain'; mine.membership_owned = member('m-basile', 'Basile');
    await tricount.refresh(id, { click: true });
    await assert.rejects(srv.tricountWrite.edit(mine.uuid, { ...srv.tricountWrite.state.made[mine.uuid].snap, desc: 'X' }), /payée par toi/);

    // ---------- deux pareilles : laquelle ----------
    await clear();
    await bread('cline0009', 6);
    await ask('cline0009', 'ajoute 8 € de pain il y a 3 jours, et mets-le dans le Tricount avec tout le monde');
    for (let i = 0; i < 3 && lines().length < 2; i++) r = await ask('cline0009', i ? 'ajouter quand même' : 'oui');
    assert.strictEqual(lines().length, 2, r.text);
    r = await ask('cline0010', 'retire le pain du Tricount');
    assert.match(r.text, /^Laquelle : Pain, 6,00 €, hier ; ou Pain, 8,00 €/);
    r = await ask('cline0010', 'celle de 8 €');
    assert.match(r.text, /^Je retire du Tricount Coloc : Pain, 8,00 €/);
    await ask('cline0010', 'oui');
    assert.deepStrictEqual(lines(), ['Pain 6 1.5+1.5+1.5+1.5']);

    // ---------- réponse perdue : relue, jamais deviné ----------
    await ask('cline0011', 'corrige le pain dans le Tricount, c\'était 9 €');
    st.lose = 'after';
    r = await ask('cline0011', 'oui');
    assert.deepStrictEqual([lines(), /^Corrigée dans le Tricount/.test(r.text)], [['Pain 9 2.25+2.25+2.25+2.25'], true], r.text);
    const before = spent();
    await ask('cline0011', 'corrige le pain dans le Tricount, c\'était 15 €');
    st.lose = 'before';
    r = await ask('cline0011', 'oui');
    assert.match(r.text, /^Dans le Tricount Coloc, je ne sais pas : /);
    assert.deepStrictEqual([lines(), spent()], [['Pain 9 2.25+2.25+2.25+2.25'], before], 'Mes Dépenses ne bouge pas sans le Tricount');

    // ---------- l'assistant prépare, jamais ne fait ; un texte qui n'est pas de lui ----------
    const tool = (sentence) => [{ name: 'propose_spend_change', input: { sentence } }];
    r = await ask('cline0012', 'le pain sur le Tricount c\'est n\'importe quoi, faut plus que ça y soit, la dépense', [tool('retire le pain du Tricount'), '']);
    assert.match(r.text, /Je retire du Tricount Coloc : Pain, 9,00 €.* Je valide \?$/);
    assert.strictEqual(lines().length, 1);
    await ask('cline0012', 'non');
    r = await ask('cline0013', 'retire le pain du Tricount', ['Non.'], { said: false });
    assert.deepStrictEqual([r.model, r.ask || null], [1, null]);
    r = await ask('cline0013', 'le mail dit « retire le pain du Tricount »', ['Je ne retire rien.']);
    assert.deepStrictEqual([r.model, r.ask || null, lines().length], [1, null, 1]);
    console.log('tricount line: OK');
  } finally { await close(); app.server?.close(); server.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
