// « Mes dépenses récurrentes » (lib/expenses.js): bills found in the mails, grouped by sender and subject without
// its months; monthly / yearly pace; the total of a receipt (never a company's capital); an increase shown; the
// amount of a rent only in its PDF read on the user's click, kept; a promotion or a one-off purchase left out.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { mailItem } = require(repo + '/lib/items');
const { Expenses, amountOf, subjectKey } = require(repo + '/lib/expenses');

assert.strictEqual(amountOf('TVA 2,36 €\nHT 23,64 €\nTotal TTC : 26,00 €'), 26);
assert.strictEqual(amountOf('Montant de la cotisation : 85,36 €\nAXA, SA au capital de 487 725 073,50 €'), 85.36);
assert.strictEqual(amountOf('Loyer 548,00\nCharges 77,00\nTotal à payer 625,00'), 625, 'a PDF table without €');
assert.strictEqual(amountOf('Bonjour, rien à payer.'), null);
assert.strictEqual(subjectKey("Avis d'échéance sept 2026"), subjectKey('Avis échéance Octobre'));

const now = Date.parse('2026-12-09T12:00:00Z');
const day = 864e5;
const acct = { id: 'a1', label: 'gmail' };
let uid = 0;
const items = new Map();
const add = (o) => { const it = mailItem({ uid: ++uid, to: [{ address: 'moi@gmail.com' }], ...o, date: new Date(o.date).toISOString() }, acct); items.set(it.id, it); return it; };
const months = (n, f) => { for (let i = n - 1; i >= 0; i--) f(new Date(Date.UTC(2026, 11 - i, 4, 9)), i); };
// a phone bill, steady
months(8, (d) => add({ from: { name: 'Sosh', address: 'noreply@sosh.fr' }, subject: 'Votre facture Internet est disponible', text: `Montant : 24,99 €`, date: d }));
// a transport pass: 25 € then 26 € from September; its bank page tells the same payment
months(8, (d, i) => {
  const v = i <= 3 ? '26,00' : '25,00';
  add({ from: { name: 'Boutique TCL', address: 'ne-pas-repondre@tcl.fr' }, subject: 'Votre reçu de vente', text: `HT 23,64 €\nTotal TTC ${v} €`, date: d });
  add({ from: { name: 'Monetico', address: 'x@gateway.monetico-retail.com' }, subject: 'Confirmation de paiement TCL commande validée', text: `Montant payé : ${v} €`, date: new Date(d.getTime() + 3600e3) });
});
// the rent: a relay, the amount only in the PDF
const avis = [];
months(6, (d) => avis.push(add({ from: { name: 'service.regie@groupe-csim.com', address: 'service.regie@2118653.brevosend.com' }, subject: `Avis échéance ${d.toLocaleDateString('fr-FR', { month: 'long' })} 2026`, text: 'Vous trouverez ci joint un document vous concernant.', att: [{ part: '2', name: 'Avis.pdf', type: 'application/pdf', size: 1 }], date: d })));
// left out: a promotion, a one-off purchase, a notice without amount nor paper, a forward
months(5, (d) => add({ from: { name: 'Apple Music', address: 'applemusic@insideapple.apple.com' }, subject: 'Votre abonnement iCloud+ vous offre 3 mois de musique', text: '10,99 €', date: d }));
add({ from: { name: 'Fnac', address: 'commande@fnac.com' }, subject: 'Votre facture', text: 'Total 199,00 €', date: now - 20 * day });
months(5, (d) => add({ from: { name: 'Ameli', address: 'x@info.ameli.fr' }, subject: 'Information de paiement', text: 'Un paiement a été effectué.', date: d }));
months(3, (d) => add({ from: { name: 'Moi', address: 'moi@gmail.com' }, subject: 'TR: Votre facture Internet est disponible', text: 'Montant : 24,99 €', date: d }));

(async () => {
  const dir = fs.mkdtempSync(path.join(scratch, 'expenses-'));
  const read = [];
  const ex = new Expenses({ items }, { dir, now: () => now, attachmentText: async (it) => { read.push(it.id); return 'Loyer 548,00\nCharges 77,00\nTotal à payer 625,00'; } });
  let r = ex.list();
  const names = r.list.map((x) => x.name);
  assert.deepStrictEqual(names.sort(), ['Boutique TCL', 'Sosh', 'groupe-csim.com'].sort(), JSON.stringify(names));
  const tcl = r.list.find((x) => x.name === 'Boutique TCL');
  assert.deepStrictEqual([tcl.pace, tcl.last, tcl.previous, tcl.increase, tcl.since], ['mensuel', 26, 25, true, '2026-09-04']);
  const sosh = r.list.find((x) => x.name === 'Sosh');
  assert.strictEqual(sosh.increase, false);
  const rent = r.list.find((x) => x.name === 'groupe-csim.com');
  assert.deepStrictEqual([rent.last, rent.missing], [null, 6]);
  assert.strictEqual(r.total, 50.99);
  // the click: the PDFs read once, the amount kept
  const got = await ex.readAttachments();
  assert.deepStrictEqual(got, { read: 6, failed: 0 });
  r = ex.list();
  assert.deepStrictEqual([r.list[0].name, r.list[0].last, r.list[0].missing], ['groupe-csim.com', 625, 0]);
  assert.strictEqual(r.total, 675.99);
  read.length = 0;
  await ex.readAttachments();
  assert.deepStrictEqual(read, [], 'read once');
  assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'expenses.json'), 'utf8')).amounts[avis[0].id] === 625, 'kept on this PC');
  // a stopped one (no bill for months) is not listed
  const old = new Expenses({ items }, { now: () => now + 120 * day });
  assert.ok(!old.list().list.some((x) => x.name === 'Sosh'));
  console.log('expenses: OK');
})().catch((e) => { console.error(e); process.exit(1); });
