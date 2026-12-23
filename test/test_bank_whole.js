// La banque de bout en bout : faux Enable Banking → vrai service (scripts/vm/banque/) → lib/bank.js → serveur de Cortex →
// cartes « À valider » (lib/bank-box.js) → faux Mes Dépenses. Et chaque état de la banque, vu des deux côtés. Tout est inventé.
'use strict';
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'bank-whole-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
process.env.CORTEX_TRICOUNT_API = 'http://127.0.0.1:9'; // jamais le vrai
const { Banque } = require(repo + '/scripts/vm/banque/banque');
const { listen } = require(repo + '/scripts/vm/banque/service');
const { dataDir, mailItem } = require(repo + '/lib/items');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const { startEnableBanking, APPLICATION, tx } = require('./fakes/enable-banking');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { pipe } = require('./fakes/banque');

const PW = 'un mot de passe inventé';
const RETURN = 'https://serveur.exemple.ts.net/banque/retour';
const DAY = 864e5;
const ymd = (ago) => { const d = new Date(Date.now() - ago * DAY); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const paid = (shop, ago) => `ACHAT CB ${shop} ${ymd(ago).slice(2).split('-').reverse().join('.')}`;
const bill = (uid, shop, amount, ago) => mailItem({ uid, messageId: `<w${uid}@x>`, to: [{ address: 'moi@x.fr' }], from: { name: shop, address: `facture@${shop.toLowerCase()}.fr` }, subject: `Votre facture ${shop} FA-${1000 + uid}`, text: `Montant total TTC : ${String(amount).replace('.', ',')} €`, date: new Date(ymd(ago) + 'T12:00:00').toISOString() }, { id: 'a1', label: 'boite' });

(async () => {
  const eb = await startEnableBanking();
  eb.st.redirects = [RETURN];
  eb.st.transactions = [
    tx('W1', ymd(3), paid('VELTA', 5), -31.42),
    tx('W2', ymd(4), paid('TEPAL', 6), -20),
    tx('W3', ymd(6), 'VIREMENT DE PERSONNE INVENTEE', 40),
    { ...tx('W4', ymd(0), paid('ATTENTE', 0), -7), status: 'PDNG' },
  ];
  let clock = Date.now();
  const make = () => new Banque({ dir: path.join(base, 'banque'), redirect: RETURN, net: eb.net, now: () => clock });
  fs.mkdirSync(path.join(base, 'banque'));
  const socket = pipe(base, 'bout-en-bout');
  let service = make();
  let door = await listen(service, socket);
  const restart = async () => { service.stop(); await new Promise((r) => door.close(r)); service = make(); door = await listen(service, socket); };

  const app = await fakeApp();
  app.db.shops = [{ word: 'velta', name: 'Velta', category: 'Loisirs' }, { word: 'tepal', name: 'Tepal', category: 'Alimentation' }];
  app.db.expenses.push({ id: 'E1', desc: 'Tepal', note: '', amount: 20, category: 'Alimentation', date: ymd(6), myShare: null, sharedWith: '' });
  const vaultDir = path.join(base, 'notes');
  fs.mkdirSync(vaultDir);
  await new MesDepenses({ dir: dataDir(vaultDir) }).connect({ url: app.url, key: WRITE });
  process.env.CORTEX_BANK_SOCKET = socket; // le serveur prend lib/bank.js de lui-même
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, remote: true });
  const call = async (p, body) => { const r = await fetch(srv.url + p, body ? { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { headers: { 'X-Cortex': '1' } }); const j = await r.json(); assert(r.ok, `${p} : ${JSON.stringify(j)}`); return j; };
  await call('/api/remote/password', { password: PW });
  const mail = bill(1, 'Velta', 31.42, 5);
  const alone = bill(2, 'Mirvo', 55, 1); // acheté hier : pas encore débité
  for (const m of [mail, alone]) srv.vault.items.set(m.id, m);
  srv.spending.rescan();

  const cards = () => call('/api/bank-cards?fresh=1');
  const mails = async () => { const l = await call('/api/spending?fresh=1'); return [l.cards.map((c) => c.merchant).sort(), (l.waiting || []).map((c) => c.merchant)]; };
  // ---------- pas encore reliée : aucune carte, les mails comme avant ----------
  for (const step of ['new', 'unlinked']) {
    assert.strictEqual((await call('/api/bank')).state, step);
    assert.strictEqual((await cards()).connected, false, step);
    assert.deepStrictEqual(await mails(), [['Mirvo', 'Velta'], []], step);
    if (step === 'new') eb.trust((await call('/api/bank/prepare', { password: PW })).certificate);
  }
  // ---------- relier, le retour de la banque, la première lecture ----------
  const { url } = await call('/api/bank/link', { application: APPLICATION, password: PW });
  assert.match(url, /^https:\/\/tilisy\.enablebanking\.com\//);
  const back = await env.rawFetch(`${srv.url}/banque/retour?code=${eb.agree()}&state=${eb.st.auths.at(-1).state}`, { redirect: 'manual' });
  assert.strictEqual(back.headers.get('location'), '/banque/retour?r=ok');
  await service.idle();
  assert.strictEqual((await call('/api/bank')).state, 'ok');
  let l = await cards();
  assert.ifError(l.error); assert.ifError(l.bankError);
  assert.deepStrictEqual(l.cards.map((c) => [c.key, c.merchant, c.amount, c.date, c.bank.bookedOn, c.category, c.bank.mail.sure?.merchant]), [['W1', 'Velta', 31.42, ymd(5), ymd(3), 'Loisirs', 'Velta']]);
  assert.deepStrictEqual(l.income.map((c) => [c.key, c.amount, c.bank.paidOn]), [['W3', 40, null]]);
  assert.strictEqual(l.there, 1, 'Tepal est déjà dans Mes Dépenses');
  assert(!JSON.stringify(l).includes('ATTENTE'), 'en attente à la banque : pas montrée');
  assert.deepStrictEqual(await mails(), [[], ['Mirvo']], 'Velta a son opération, Mirvo attend son débit');
  assert.strictEqual(app.db.expenses.length, 1, "rien n'est parti sans clic");
  // ---------- le clic : une dépense, une seule ----------
  const c = l.cards[0];
  const fields = { key: c.key, desc: c.desc, category: c.category, note: c.note };
  await call('/api/bank-cards/send', fields);
  assert.strictEqual((await call('/api/bank-cards/send', fields)).already, true);
  assert.deepStrictEqual(app.db.expenses.slice(1).map((e) => [e.desc, e.amount, e.date]), [['Velta', 31.42, ymd(5)]]);

  // ---------- les autres états : ce que le service dit, ce que les cartes en font ----------
  const state = async (want) => assert.strictEqual((await call('/api/bank')).state, want);
  const until = (await call('/api/bank')).until;
  clock = until - 5 * DAY;
  await state('renew');
  l = await cards();
  assert.deepStrictEqual([l.connected, l.bankError, l.income.length], [true, undefined, 1], 'à renouveler : rien ne change encore');
  clock = until + DAY;
  await state('expired');
  l = await cards();
  assert.match(l.bankError, /accord est fini/);
  assert.strictEqual(l.income.length, 1, 'ce qui a été lu reste');
  clock = Date.now();
  // le serveur redémarre : verrouillée, dit une fois ; les mails déjà pris par une opération ne redeviennent pas des cartes
  await restart();
  await state('locked');
  l = await cards();
  assert.deepStrictEqual([l.connected, l.cards.length, l.income.length, l.error], [true, 0, 0, undefined]);
  assert.match(l.bankError, /verrouillée.*mot de passe Cortex/);
  assert.deepStrictEqual(await mails(), [[], ['Mirvo']]);
  await call('/api/bank/unlock', { password: PW });
  await state('ok');
  l = await cards();
  assert.deepStrictEqual([l.bankError, l.income.length, l.cards.length], [undefined, 1, 0]);
  // le service tombe : en panne, pas « pas installée »
  service.stop();
  await new Promise((r) => door.close(r));
  await state('down');
  l = await cards();
  assert.deepStrictEqual([l.connected, l.income.length], [true, 0]);
  assert.match(l.bankError, /ne répond pas/);
  assert.deepStrictEqual(await mails(), [[], ['Mirvo']]);
  // rien de la banque en clair dans ce que Cortex garde
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? walk(path.join(d, f.name)) : [path.join(d, f.name)]));
  for (const f of [...walk(process.env.CORTEX_DATA_DIR), ...walk(vaultDir)]) assert(!/PERSONNE INVENTEE|ACHAT CB/.test(fs.readFileSync(f, 'latin1')), f);

  srv.close(); srv.server.closeAllConnections?.();
  app.server.close(); app.server.closeAllConnections();
  await eb.close();
  console.log('bank_whole (banque → service → cartes → Mes Dépenses) OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
