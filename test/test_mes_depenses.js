// Mes Dépenses (l'appli de budget de l'utilisateur) : lib/mes-depenses.js (la clé, chiffrée, essayée avant d'être
// gardée, jamais renvoyée), lib/spending.js (les dépenses des mails : une carte par achat, commande et facture réunies,
// intermédiaire de paiement, annulation, PDF lu au clic, ce que Claude a trouvé ; jamais deux fois : journal local,
// « réf. cortex » relue dans Mes Dépenses, même montant à ±10 jours mis à part), public/spending-view.js (cartes
// échappées), lib/routes/spending.js (refusées à l'assistant). Sur un faux Mes Dépenses, jamais le vrai.
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { mailItem } = require(repo + '/lib/items');
const S = require(repo + '/lib/spending');
const { MesDepenses, cleanUrl } = require(repo + '/lib/mes-depenses');
const View = require(repo + '/public/spending-view.js');

// ---------- un faux Mes Dépenses (api/expenses.js, categories.js, events.js, photo.js du dépôt mes-depenses) ----------
const WRITE = 'md_' + 'w'.repeat(43);
const READ = 'md_' + 'r'.repeat(43);
function fakeApp() {
  const db = {
    categories: [
      { id: 'c1', name: 'Alimentation', icon: '🛒', color: '#0a0', budget: 200 }, { id: 'c2', name: 'Transport', icon: '🚆', color: '#00a', budget: null },
      { id: 'c3', name: 'Loisirs', icon: '🎮', color: '#a0a', budget: 50 }, { id: 'c4', name: 'Abonnements', icon: '🔁', color: '#aa0', budget: null },
      { id: 'c5', name: 'Autre', icon: '📦', color: '#888', budget: null }, { id: 'c6', name: 'Revenus', icon: '💶', color: '#0aa', budget: null },
    ],
    events: [{ id: 'ev1', name: 'Vacances Lyon', icon: '🏖️' }],
    expenses: [],
    photos: {},
    seen: [],
  };
  let n = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const out = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      db.seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, token: req.headers['x-cortex-token'], cookie: req.headers.cookie });
      const key = String(req.headers.authorization || '').replace(/^Bearer /, '');
      if (key !== WRITE && key !== READ) return out(401, { error: 'Session expirée, reconnectez-vous.' });
      if (req.method !== 'GET' && key === READ) return out(403, { error: 'Cette clé API est en lecture seule.' });
      const b = body ? JSON.parse(body) : {};
      const u = new URL(req.url, 'http://x');
      if (u.pathname === '/api/categories') return out(200, db.categories);
      if (u.pathname === '/api/events') return out(200, db.events);
      if (u.pathname === '/api/photo' && req.method === 'PUT') { db.photos[b.id] = b.data; return out(200, { ok: true }); }
      if (u.pathname !== '/api/expenses') return out(404, { error: 'introuvable' });
      if (req.method === 'GET') return out(200, db.expenses);
      const ok = Number(b.amount) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') && db.categories.some((c) => c.name === b.category) && String(b.note || '').length <= 280 && String(b.desc || '').length <= 60;
      if (!ok) return out(400, { error: 'Données de dépense invalides.' });
      if (req.method === 'PUT') return out(404, { error: 'Dépense introuvable.' });
      const e = { id: 'x' + ++n, desc: b.desc, note: b.note, amount: b.amount, category: b.category, date: b.date, myShare: b.myShare ?? null, sharedWith: b.sharedWith || '', eventId: b.eventId || null };
      db.expenses.push(e);
      return out(201, e);
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ db, server, url: `http://127.0.0.1:${server.address().port}` })));
}

// ---------- les mails ----------
const acct = { id: 'a1', label: 'gmail' };
let uid = 0;
const items = new Map();
const add = (o) => { const it = mailItem({ uid: ++uid, to: [{ address: 'moi@gmail.com' }], messageId: `<m${uid}@x>`, ...o, date: new Date(o.date).toISOString() }, acct); items.set(it.id, it); return it; };
const amazon1 = add({ from: { name: 'Amazon.fr', address: 'confirmation-commande@amazon.fr' }, subject: 'Votre commande Amazon.fr', text: 'Commande n° 402-1234567-7654321\nTotal de la commande : 34,99 €\nPayé avec Visa se terminant par 4242', date: '2026-12-01T10:00:00+01:00' });
const amazon2 = add({ from: { name: 'Amazon.fr', address: 'expedition@amazon.fr' }, subject: 'Votre facture pour la commande 402-1234567-7654321', text: 'Facture\nCommande n° 402-1234567-7654321\nMontant total TTC : 34,99 €', date: '2026-12-02T09:00:00+01:00' });
const shop = add({ from: { name: 'Boutique Mangas', address: 'shop@mangas-store.com' }, subject: 'Confirmation de votre achat', text: 'Merci pour votre achat !\nTotal : 18,50 €', date: '2026-12-05T18:00:00+01:00' });
const paypal = add({ from: { name: 'PayPal', address: 'service@paypal.fr' }, subject: 'Reçu de votre paiement à Boutique Mangas', text: 'Vous avez envoyé un paiement de 18,50 € EUR à Boutique Mangas', date: '2026-12-05T18:05:00+01:00' });
const sncf = add({ from: { name: 'SNCF Connect', address: 'noreply@connect.sncf' }, subject: 'Confirmation de votre réservation', text: 'Dossier ABC123X\nMontant payé : 42,00 €', date: '2026-12-06T08:00:00+01:00' });
const cancelled = add({ from: { name: 'Fnac', address: 'commande@fnac.com' }, subject: 'Confirmation de commande', text: 'Commande n° FN778899\nTotal 129,99 €', date: '2026-12-03T08:00:00+01:00' });
add({ from: { name: 'Fnac', address: 'commande@fnac.com' }, subject: 'Annulation de votre commande', text: 'Votre commande n° FN778899 est annulée, vous serez remboursé.', date: '2026-12-04T08:00:00+01:00' });
const rent = add({ from: { name: 'Régie', address: 'regie@foncia.fr' }, subject: 'Votre quittance de loyer', text: 'Vous trouverez ci-joint votre quittance.', att: [{ part: '2', name: 'Quittance.pdf', type: 'application/pdf', size: 30000 }], date: '2026-12-07T08:00:00+01:00' });
const resto = add({ from: { name: 'Uber Eats', address: 'uber@uber.com' }, subject: 'Votre reçu Uber Eats', text: 'Total 23,40 €', att: [{ part: '3', name: 'recu.png', type: 'image/png', size: 60000 }], date: '2026-12-08T20:00:00+01:00' });
add({ from: { name: 'Carrefour', address: 'drive@carrefour.fr' }, subject: 'Votre facture Carrefour Drive', text: 'Montant TTC : 56,78 €', date: '2026-12-09T12:00:00+01:00' });
// laissés de côté : une promotion, un transfert, un mail écrit par l'utilisateur, une relance
add({ from: { name: 'Zalando', address: 'newsletter@zalando.fr' }, subject: 'Soldes : -50 % sur ta commande', text: 'Total 10,00 €', date: '2026-12-08T08:00:00+01:00' });
add({ from: { name: 'Moi', address: 'moi@gmail.com' }, subject: 'TR: Votre commande Amazon.fr', text: 'Total 34,99 €', date: '2026-12-02T12:00:00+01:00' });
add({ from: { name: 'Moi', address: 'moi@gmail.com' }, subject: 'Facture du baby-sitting', text: 'Total 30,00 €', date: '2026-12-02T12:00:00+01:00' });
add({ from: { name: 'Free', address: 'facture@free.fr' }, subject: 'Rappel de paiement', text: 'Montant : 29,99 €', date: '2026-12-09T08:00:00+01:00' });
// ce que Claude a trouvé en lisant un mail (lib/mail-actions.js)
const found = [{ id: 'f1', amount: 42, merchant: 'SNCF', date: '2026-12-06', category: 'Transport', mailId: sncf.id, what: 'Train Paris-Lyon', paid: 'carte' }];

// ---------- 1. les fonctions pures ----------
assert.strictEqual(S.paidWith('Payé avec Visa se terminant par 4242', 'amazon.fr'), 'carte ••4242');
assert.strictEqual(S.paidWith('rien', 'paypal.fr'), 'PayPal');
assert.strictEqual(S.paidWith('Prélèvement SEPA le 5', 'edf.fr'), 'prélèvement');
assert.strictEqual(S.orderOf('Commande n° 402-1234567-7654321'), '402-1234567-7654321');
assert.strictEqual(S.orderOf('Votre facture de 2026'), null, 'an année n\'est pas une commande');
assert.strictEqual(S.merchantOf(amazon1), 'Amazon');
assert.strictEqual(S.guessCategory({ text: 'uber.com Uber Eats' }, [{ name: 'Alimentation' }, { name: 'Autre' }]), 'Alimentation');
assert.strictEqual(S.guessCategory({ claude: 'transport', text: '' }, [{ name: 'Transport' }, { name: 'Autre' }]), 'Transport');
assert.strictEqual(S.guessCategory({ text: 'inconnu' }, [{ name: 'Revenus' }, { name: 'Autre' }]), 'Autre');
const long = S.noteWithRef('x'.repeat(400), 'abcdef12');
assert.ok(long.length <= 280 && long.endsWith('réf. cortex abcdef12'), long);
assert.strictEqual(S.noteWithRef('Commande 1 · réf. cortex 00000000', 'abcdef12'), 'Commande 1 · réf. cortex abcdef12', 'une seule référence');

const own = new Set(['moi@gmail.com']);
const cards = S.findSpending({ items: items.values(), found, own });
const byFirst = (it) => cards.find((c) => c.mails.includes(it.id));
assert.strictEqual(cards.filter((c) => !c.cancelled).length, 6, JSON.stringify(cards.map((c) => [c.merchant, c.amount])));
const az = byFirst(amazon1);
assert.deepStrictEqual([az.mails.length, az.amount, az.order, az.paid, az.date], [2, 34.99, '402-1234567-7654321', 'carte ••4242', '2026-12-01'], 'la commande et sa facture : une carte');
assert.strictEqual(byFirst(amazon2), az);
const mg = byFirst(shop);
assert.deepStrictEqual([mg.mails.length, mg.merchant, mg.paid], [2, 'Boutique Mangas', 'PayPal'], 'le reçu PayPal dit comment c\'est payé');
assert.strictEqual(byFirst(paypal), mg);
const train = byFirst(sncf);
assert.deepStrictEqual([train.merchant, train.what, train.claudeCategory], ['SNCF', 'Train Paris-Lyon', 'Transport'], 'ce que Claude a lu');
assert.strictEqual(byFirst(cancelled).cancelled, true, 'une commande annulée');
assert.deepStrictEqual([byFirst(rent).amount, byFirst(rent).needsRead], [null, true], 'le montant est dans le PDF');
assert.ok(byFirst(resto).image, 'la photo du reçu');
assert.ok(!cards.some((c) => /zalando|free\.fr/.test(c.domain)), 'ni promotion ni relance');
assert.ok(!cards.some((c) => c.mails.some((id) => items.get(id).mail.fromAddress === 'moi@gmail.com')), 'ni transfert ni mail écrit par l\'utilisateur');
assert.strictEqual(new Set(cards.map((c) => c.ref)).size, cards.length);
assert.deepStrictEqual(S.findSpending({ items: items.values(), found, own }).map((c) => c.ref), cards.map((c) => c.ref), 'les mêmes références d\'une lecture à l\'autre');

const m1 = S.matchRemote({ ref: 'aa', amount: 56.78, date: '2026-12-09' }, [{ id: 'r1', desc: 'Courses', amount: 56.78, date: '2026-12-01', category: 'Alimentation', note: '' }, { id: 'r2', amount: 56.78, date: '2026-11-01', note: '' }]);
assert.deepStrictEqual(m1.maybe.map((x) => x.id), ['r1'], 'même montant à ±10 jours');
assert.strictEqual(S.matchRemote({ ref: 'abcdef12', amount: 1, date: '2026-12-09' }, [{ id: 'r9', note: 'x · réf. cortex abcdef12' }]).sent.id, 'r9');

// ---------- 1 bis. le montant d'un mail : le total payé, jamais un prix unitaire ni des chiffres collés ----------
// (mises en page relevées sur de vrais mails : le mot « Total » sur une ligne, le montant sur la suivante)
const amt = (t) => S.mailAmount(t);
// boutique PrestaShop : la taille « 42-46 » collée au prix, le total sous son libellé
assert.deepStrictEqual(amt('RÉFÉRENCE\nPRODUIT\nPRIX UNITAIRE\nQUANTITÉ\nPRIX TOTAL\nFZ3075-100Chaussettes - Tailles : 42-4620,00 €120,00 €\nPRODUITS\n20,00 €\nRÉDUCTIONS\n0,00 €\nLIVRAISON\n0,00 €\nTVA TOTALE\n3,33 €\nTOTAL PAYÉ\n20,00 €\nTRANSPORTEUR : Retrait'), { amount: 20, sure: true });
// boutique Shopify : un prix au litre plus gros que le total
assert.deepStrictEqual(amt('Sirops × 1\n5x5 cl\n13,20€\n52,80€/l\nSous-total\n13,20€\nExpédition\n6,90€\nTaxes\n1,84€\nTotal\n20,10€ EUR\nInformations client'), { amount: 20.1, sure: true });
// le signe avant le nombre, un sous-total avant les frais
assert.deepStrictEqual(amt('1x Tacos - 15,90 €\nSous-total €15.90\nFrais de service €1.75\nFrais de livraison €2.79\nPourboire €0.00\nCrédit -€0.00\nTotal €20.44'), { amount: 20.44, sure: true });
// « Total HT » n'est pas le total ; « Carte de crédit : 26,00€ » n'est pas un crédit
assert.deepStrictEqual(amt('10%\n2,36€\n23,64€\n26,00€\nTotal :\nTotal HT : 23,64€\nMontant TVA : 2,36€\nTotal TTC : 26,00€\nMoyens de paiement :\nCarte de crédit : 26,00€'), { amount: 26, sure: true });
assert.deepStrictEqual(amt('Sous total (HT)\n658,17 €\nSous-total 789,80 €\nFrais de port 0,00 €\nTVA et autres taxes 131,63 €\nMontant total (TVA incluse) 790,80 €'), { amount: 790.8, sure: true });
// ce qui est payé l'emporte sur le total (une réduction après le total), où qu'il soit dans le mail
assert.deepStrictEqual(amt('Montant payé\n31,30 €\nArticle\n25,00 €\nFrais de port\n4,35 €\nFrais\n1,95 €'), { amount: 31.3, sure: true });
assert.deepStrictEqual(amt('Total 50,00 €\nRemise -5,00 €\nNet à payer 45,00 €'), { amount: 45, sure: true });
assert.deepStrictEqual(amt('Total articles\n50,00 €\nCode promo\n-5,00 €\nTotal\n45,00 €'), { amount: 45, sure: true }, 'deux « total » : le dernier');
assert.deepStrictEqual(amt('Montant des billets : 1 x 12€ + 1 x 12€\nMontant payé : 24,00€'), { amount: 24, sure: true });
assert.deepStrictEqual(amt('Total\n805,49 €Vos offres débloquées'), { amount: 805.49, sure: true }, 'du texte collé après le montant');
assert.deepStrictEqual(amt('Votre facture du 02/12/2026 d\'un montant de 24,99 € est disponible.'), { amount: 24.99, sure: true });
assert.deepStrictEqual(amt('N° de facture : R261265020\n32.17 € TTC\n- parrainer votre entourage et obtenir 20€...'), { amount: 32.17, sure: true });
assert.deepStrictEqual(amt('Numero de commande : 1711513\nMontant : 65,00&euro;'), { amount: 65, sure: true });
assert.deepStrictEqual(amt('Total14,92 €\nPaiements\nApple Pay Visa ••••093514,92 €'), { amount: 14.92, sure: true });
assert.deepStrictEqual(amt('Total : 1 234,56 €'), { amount: 1234.56, sure: true });
assert.deepStrictEqual(amt('Price:\n€46.99\nMontant du produit\n46.99 EUR\nFrais d\'expédition\n5.99 EUR\nMontant total\n52.98 EUR'), { amount: 52.98, sure: true }, '« montant du produit » n\'est pas « montant dû »');
assert.deepStrictEqual(amt('TVA 5,5 %\n169,00 €\nCashless (crédité : 19€ (1€ frais))\n20,00 €\n378,00 €TOTAL TTC'), { amount: 378, sure: true }, 'le libellé collé après le montant');
assert.deepStrictEqual(amt('Veuillez trouver la facture n°LS19 de 34,00 € concernant :\nLoyer maximum charges comprises : 700 €'), { amount: 34, sure: true });
assert.deepStrictEqual(amt('TARIF ABONNÉ15,00 €Catégorie : 14 - Place : 198Frais de gestion :0,00 €Montant total :5,00 €'), { amount: 5, sure: true });
assert.deepStrictEqual(amt('Quantité : 1\n127€43\nÉco-part incluse\n129€99'), { amount: 129.99, sure: false }, '129€99');
// sans libellé de total : le plus gros montant, et la carte le dit « à vérifier »
assert.deepStrictEqual(amt('Renouv. le 8 janvier 2027\n0,99 €\nDont TVA à 20 %\n0,16 €\nSous-total\n0,83 €\nVisa •••• 2315 (Apple Pay)\n0,99 €'), { amount: 0.99, sure: false });
assert.deepStrictEqual(amt('Abonnement à 3,99€/mois'), { amount: null, sure: false }, 'un prix par mois n\'est pas une dépense');
assert.deepStrictEqual(amt('Bonjour, votre colis est parti.'), { amount: null, sure: false });

// le mail du marchand et celui de sa banque (PayPlug, Monetico…) : une carte ; le mail sans montant du même jour aussi
{
  const list = new Map();
  let n = 0;
  const put = (o) => { const it = mailItem({ uid: 900 + ++n, to: [{ address: 'moi@gmail.com' }], messageId: `<g${n}@x>`, ...o, date: new Date(o.date).toISOString() }, acct); list.set(it.id, it); return it; };
  const b1 = put({ from: { name: 'Baskets', address: 'no-reply@baskets-shop.com' }, subject: '[Baskets] Confirmation de commande', text: 'PRIX TOTAL\nAB12-100Chaussettes - Tailles : 42-4620,00 €120,00 €\nTOTAL PAYÉ\n20,00 €', date: '2026-12-10T21:59:00+01:00' });
  const b2 = put({ from: { name: 'PayPlug', address: 'noreply@payplug.com' }, subject: 'baskets - Paiement de 20,00 € accepté', text: 'Votre paiement de 20,00 € a été accepté.', date: '2026-12-10T22:00:00+01:00' });
  const b3 = put({ from: { name: 'Baskets', address: 'no-reply@baskets-shop.com' }, subject: '[Baskets] Paiement accepté', text: 'Votre paiement est accepté.', att: [{ part: '2', name: 'FA1003.pdf', type: 'application/pdf', size: 30000 }], date: '2026-12-10T22:01:00+01:00' });
  const t1 = put({ from: { name: 'Monetico', address: 'ne-pas-repondre@gateway.monetico-retail.com' }, subject: '[Confirmation de paiement] Transports – Commande 1938651 validée', text: 'Montant : 26,00 EUR', date: '2026-12-01T08:00:00+01:00' });
  const t2 = put({ from: { name: 'Transports', address: 'boutique@transports-ville.fr' }, subject: 'Votre reçu de vente', text: 'Total HT : 23,64€\nTotal TTC : 26,00€', date: '2026-12-01T08:01:00+01:00' });
  put({ from: { name: 'Journal', address: 'offres@email.journal.fr' }, subject: '⏳ Dernières heures : l\'abonnement à 3,99€/mois', text: 'Puis 10,99 € par mois', date: '2026-12-08T08:00:00+01:00' });
  // ni un avis de suivi, ni un paiement refusé, ni un chiffre dans un mail qui n'est pas un reçu
  put({ from: { name: 'Baskets', address: 'no-reply@baskets-shop.com' }, subject: '[Baskets] Votre commande est disponible en boutique', text: 'TOTAL PAYÉ\n20,00 €', date: '2026-12-15T10:00:00+01:00' });
  put({ from: { name: 'Modèle', address: 'billing@mail.modele.com' }, subject: '€21.60 payment to Modèle was unsuccessful', text: 'Amount due €21.60', date: '2026-12-10T10:00:00+01:00' });
  put({ from: { name: 'Miles', address: 'info@info-miles.com' }, subject: 'Nouveau : votre nouvelle option de paiement en ligne', text: 'Dès 10 € dépensés', date: '2026-12-09T10:00:00+01:00' });
  put({ from: { name: 'Cashback', address: 'hello@mail.cashback.fr' }, subject: 'Récupère ton cashback instantanément grâce aux bons d\'achat', text: 'Total 179,56 €', date: '2026-12-08T08:00:00+01:00' });
  const out = S.findSpending({ items: list.values(), own: new Set(['moi@gmail.com']) });
  assert.strictEqual(out.length, 2, JSON.stringify(out.map((c) => [c.merchant, c.amount, c.mails.length])));
  const bk = out.find((c) => c.mails.includes(b1.id));
  assert.deepStrictEqual([bk.amount, bk.unsure, bk.merchant, bk.mails.length, bk.mails.includes(b2.id), bk.mails.includes(b3.id), bk.needsRead], [20, false, 'Baskets', 3, true, true, false]);
  const tc = out.find((c) => c.mails.includes(t1.id));
  assert.deepStrictEqual([tc.amount, tc.merchant, tc.mails.includes(t2.id)], [26, 'Transports', true]);
}
{
  const it = mailItem({ uid: 990, to: [{ address: 'moi@gmail.com' }], messageId: '<u@x>', from: { name: 'Pomme', address: 'no_reply@email.pomme.com' }, subject: 'Votre reçu', text: 'Renouv. le 8 janvier\n0,99 €\nVisa •••• 2315\n0,99 €', date: new Date('2026-12-08T10:00:00+01:00').toISOString() }, acct);
  const [c] = S.findSpending({ items: [it], own: new Set() });
  assert.deepStrictEqual([c.amount, c.unsure], [0.99, true]);
  assert.ok(/à vérifier/.test(View.cardHtml({ ...c, desc: 'Pomme', note: '', category: 'Autre', maybe: [] }, { categories: [{ name: 'Autre' }], events: [], spent: {} })), 'la carte dit que le montant est à vérifier');
}

// ---------- 1 ter. les achats dont l'objet ne dit pas « commande » : Amazon, SNCF, une course, PayPal ----------
{
  const list = new Map();
  let n = 0;
  const put = (o) => { const it = mailItem({ uid: 700 + ++n, to: [{ address: 'moi@gmail.com' }], messageId: `<h${n}@x>`, ...o, date: new Date(o.date).toISOString() }, acct); list.set(it.id, it); return it; };
  const amazon = { name: 'Amazon.fr', address: 'confirmation-commande@amazon.fr' };
  const sncfc = { name: 'SNCF Connect', address: 'noreply@connect.sncf' };
  const block = (order, prices, total) => `N° de commande\n${order}\nConsulter ou modifier cette commande\nhttps://www.amazon.fr/your-orders/order-details?orderID=${order}&ref_=x\n${prices.map((x) => `Article\nQuantité: 1\n${x} EUR`).join('\n')}\nTotal\n${total} EUR`;
  const one = put({ from: amazon, subject: 'Commandé : « Offre Sac pour Casque, livraison... »', text: block('403-1111111-1111111', ['13.59'], '13.59'), date: '2026-12-01T06:04:00+01:00' });
  const ship = put({ from: { name: 'Amazon.fr', address: 'expedition@amazon.fr' }, subject: 'Expédié : "Offre Sac..."', text: block('403-1111111-1111111', ['13.59'], '13.59'), date: '2026-12-02T06:04:00+01:00' });
  const two = put({ from: amazon, subject: 'Commandés : « Objet Connecté -... » et 2 articles supplémentaires', text: block('404-2222222-2222222', ['39.96', '20.29'], '60.25') + '\n' + block('404-3333333-3333333', ['44.82'], '47.82'), date: '2026-12-03T21:30:00+01:00' });
  const go = put({ from: sncfc, subject: 'Votre voyage Lyon - Valence, aller le vendredi 11 décembre 2026', text: 'Référence dossier : S4ZGP3\n- Total commande : 8,60 €', date: '2026-12-11T18:10:00+01:00' });
  const back = put({ from: sncfc, subject: 'Votre voyage Valence - Lyon, aller le dimanche 13 décembre 2026', text: 'Référence dossier : 9PJVH3\n- Total commande : 8,60 €', date: '2026-12-13T17:16:00+01:00' });
  const ride = put({ from: { name: 'Bolt', address: 'lyon@bolt.eu' }, subject: 'Récapitulatif de votre course du samedi', text: 'Total\n14,90 €', date: '2026-12-05T23:00:00+01:00' });
  const pp = put({ from: { name: 'PayPal', address: 'service@paypal.fr' }, subject: 'Boutique Ltd.: 30,00 € EUR', text: 'Vous avez payé 30,00 € EUR à Boutique Ltd.', date: '2026-12-06T10:00:00+01:00' });
  put({ from: { name: 'Airbnb', address: 'automated@airbnb.com' }, subject: 'Lyon : des logements rien que pour vous', text: 'Total 243 €', date: '2026-12-07T10:00:00+01:00' });
  put({ from: { name: 'SNCF', address: 'info@mail.sncf-connect.com' }, subject: 'Votre voyage de rêve commence ici', text: 'Dès 19 €', date: '2026-12-07T10:00:00+01:00' });
  const out = S.findSpending({ items: list.values(), own: new Set(['moi@gmail.com']) });
  const of = (it) => out.filter((c) => c.mails.includes(it.id));
  assert.strictEqual(out.length, 7, JSON.stringify(out.map((c) => [c.merchant, c.amount, c.order, c.subject])));
  assert.deepStrictEqual(of(one).map((c) => [c.amount, c.order]), [[13.59, '403-1111111-1111111']], 'le nom d\'un article entre guillemets ne compte pas');
  assert.deepStrictEqual(of(ship), []);
  assert.deepStrictEqual(of(two).map((c) => [c.amount, c.order]), [[60.25, '404-2222222-2222222'], [47.82, '404-3333333-3333333']], 'deux commandes dans un mail : deux cartes');
  assert.deepStrictEqual([of(go).length, of(back).length, of(go)[0] !== of(back)[0]], [1, 1, true], 'deux trajets au même prix : deux dépenses');
  assert.deepStrictEqual([of(ride)[0].amount, of(pp)[0].amount], [14.9, 30]);
  assert.strictEqual(new Set(out.map((c) => c.ref)).size, 7);
  // ignorer l'une des deux commandes d'un mail laisse l'autre
  const sp0 = new S.Spending({ items: list }, { dir: fs.mkdtempSync(path.join(scratch, 'mesdep-two-')), client: {}, own: () => new Set() });
  const [k1, k2] = of(two).map((c) => c.key);
  assert.deepStrictEqual(sp0.ignore([k1]), { ignored: 1 });
  assert.deepStrictEqual([sp0._done(sp0._find(k1)), sp0._done(sp0._find(k2))], [true, false]);
  sp0.undoIgnore(k1);
  assert.strictEqual(sp0._done(sp0._find(k1)), false);
}

// ---------- 2. les cartes : tout est échappé ----------
const evil = { key: 'k"><img src=x>', ref: 'r', mails: ['Mail/<b>'], amount: 1, date: '2026-12-01', merchant: '<script>alert(1)</script>', desc: '"><svg onload=1>', note: '</textarea><img src=x onerror=1>', category: 'Autre', subject: '<i>objet</i>', maybe: [{ id: '"x', desc: '<b>d</b>', amount: 1, date: '2026-12-01', category: '<u>' }] };
const html = View.cardHtml(evil, { categories: [{ name: 'Autre', icon: '<i>' }], events: [{ id: '"e', name: '<b>' }] });
assert.ok(!/<script|<img|<svg|<b>|<i>|<u>/i.test(html.replace(/<(\/?)(form|div|b|span|button|label|input|select|option|textarea)( [^<>]*)?>/g, '')), html);
assert.ok(!html.includes('</textarea><img'), 'la note ne sort pas de sa case');
assert.match(View.budgetLine({ categories: [{ name: 'Loisirs', icon: '', budget: 50 }], spent: { '2026-12': { Loisirs: 40 } } }, { category: 'Loisirs', date: '2026-12-05', amount: 18.5 }), /58,50.*sur 50,00.*décembre — budget dépassé/);

(async () => {
  const app = await fakeApp();
  const dir = fs.mkdtempSync(path.join(scratch, 'mesdep-'));
  try {
    // ---------- 3. la clé ----------
    assert.throws(() => cleanUrl('http://exemple.fr'), /https/);
    assert.throws(() => cleanUrl('https://u:p@exemple.fr'), /nom ni mot de passe/);
    assert.strictEqual(cleanUrl('https://depenses.exemple.fr/api/'), 'https://depenses.exemple.fr');
    assert.throws(() => cleanUrl(''), /adresse/);
    const md = new MesDepenses({ dir });
    assert.deepStrictEqual(md.status().connected, false);
    await assert.rejects(md.call('GET', '/api/expenses'), /pas branché/);
    await assert.rejects(md.connect({ url: app.url, key: 'abc' }), /md_/);
    await assert.rejects(md.connect({ url: app.url, key: 'md_' + 'z'.repeat(43) }), /n'accepte plus cette clé/);
    await assert.rejects(md.connect({ url: app.url, key: READ }), /lecture seule/, 'une clé en lecture seule est refusée');
    assert.strictEqual(fs.existsSync(path.join(dir, 'mes-depenses.json')), false, 'rien de gardé');
    const writes = app.db.expenses.length;
    const st = await md.connect({ url: app.url + '/', key: WRITE });
    assert.deepStrictEqual([st.connected, st.url, st.prefix], [true, app.url, 'md_wwww']);
    assert.strictEqual(app.db.expenses.length, writes, 'l\'essai du droit d\'écrire n\'écrit rien');
    const raw = fs.readFileSync(path.join(dir, 'mes-depenses.json'), 'utf8');
    assert.ok(!raw.includes(WRITE) && !JSON.stringify(st).includes(WRITE), 'la clé chiffrée, jamais renvoyée');
    assert.ok(app.db.seen.every((r) => !r.token && !r.cookie), 'ni le secret local de Cortex ni un cookie');

    // ---------- 4. les cartes et l'envoi ----------
    app.db.expenses.push({ id: 'old', desc: 'Courses', note: '', amount: 56.78, category: 'Alimentation', date: '2026-12-08' }); // saisie à la main
    const vault = { items };
    const texts = [];
    const now = () => Date.parse('2026-12-16T12:00:00+01:00'); // les mails de l'essai sont de décembre 2026
    const oldBuy = add({ from: { name: 'Librairie', address: 'commande@librairie-du-coin.fr' }, subject: 'Confirmation de commande', text: 'Total : 12,00 €', date: '2026-09-01T10:00:00+02:00' });
    const sp = new S.Spending(vault, {
      dir, client: md, found: () => found, own: () => own, now,
      attachmentText: async (id, name) => { texts.push([id, name]); return 'Quittance\nTotal à payer 625,00 €'; },
      attachmentBytes: async () => require('sharp')({ create: { width: 900, height: 600, channels: 3, background: '#fff' } }).png().toBuffer(),
    });
    let l = await sp.list();
    assert.strictEqual(l.cards.length, 5, JSON.stringify(l.cards.map((c) => c.merchant)));
    assert.strictEqual(l.older, 1, 'une dépense de plus de deux mois : comptée, montrée au clic');
    assert.ok((await sp.list({ all: true })).cards.some((c) => c.mails.includes(oldBuy.id)));
    assert.deepStrictEqual(l.likely.map((c) => c.merchant), ['Carrefour'], 'déjà saisie à la main : à part');
    assert.deepStrictEqual(l.likely[0].maybe.map((x) => x.id), ['old']);
    const cAz = l.cards.find((c) => c.merchant === 'Amazon');
    assert.match(cAz.note, /^Commande 402-1234567-7654321 · Payé par carte ••4242 · Mail de Amazon du 01\/12\/2026$/);
    assert.strictEqual(cAz.category, 'Loisirs');
    assert.strictEqual(l.cards.find((c) => c.merchant === 'SNCF').desc, 'SNCF : Train Paris-Lyon');
    assert.strictEqual(l.cards.find((c) => c.merchant === 'SNCF').category, 'Transport');
    assert.strictEqual(l.cards.find((c) => c.merchant === 'Uber Eats').category, 'Alimentation');
    assert.deepStrictEqual(l.events, [{ id: 'ev1', name: 'Vacances Lyon', icon: '🏖️' }]);
    assert.deepStrictEqual(l.spent['2026-12'], { Alimentation: 56.78 });

    // vérifié avant l'envoi
    await assert.rejects(sp.send(cAz.key, { ...cAz, category: 'Inconnue' }), /Catégorie inconnue/);
    await assert.rejects(sp.send(cAz.key, { ...cAz, amount: '-3' }), /Montant/);
    await assert.rejects(sp.send(cAz.key, { ...cAz, shared: true, myShare: 99 }), /part/);
    await assert.rejects(sp.send(cAz.key, { ...cAz, eventId: 'zzz' }), /Événement/);
    await assert.rejects(sp.send('order:nulle:part', cAz), /a changé/);
    // le double clic : un seul envoi
    const fields = { ...cAz, desc: 'Manette', amount: '34,99', note: cAz.note, shared: true, myShare: '17.50', sharedWith: 'Léa', eventId: 'ev1' };
    const both = await Promise.allSettled([sp.send(cAz.key, fields), sp.send(cAz.key, fields)]);
    assert.deepStrictEqual(both.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
    const sent = app.db.expenses.find((e) => e.desc === 'Manette');
    assert.deepStrictEqual([sent.amount, sent.category, sent.myShare, sent.sharedWith, sent.eventId, sent.date], [34.99, 'Loisirs', 17.5, 'Léa', 'ev1', '2026-12-01']);
    assert.ok(sent.note.endsWith(`réf. cortex ${cAz.ref}`) && sent.note.startsWith('Commande 402'), sent.note);
    await assert.rejects(sp.send(cAz.key, fields), /déjà traitée/);
    l = await sp.list({ fresh: true });
    assert.ok(!l.cards.some((c) => c.key === cAz.key), 'envoyée : la carte part');
    assert.ok(app.db.seen.filter((r) => r.method === 'POST').every((r) => r.auth === `Bearer ${WRITE}`));

    // un autre Cortex (ses propres données) : la référence relue dans Mes Dépenses, rien envoyé deux fois
    const dir2 = fs.mkdtempSync(path.join(scratch, 'mesdep2-'));
    const md2 = new MesDepenses({ dir: dir2 });
    await md2.connect({ url: app.url, key: WRITE });
    const sp2 = new S.Spending(vault, { dir: dir2, client: md2, found: () => found, own: () => own, now });
    const l2 = await sp2.list();
    assert.ok(!l2.cards.some((c) => c.key === cAz.key), 'reconnue par sa référence');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir2, 'spending.json'), 'utf8')).mails[amazon1.id].status, 'sent');

    // déjà là : « Ajouter quand même » ou « C'est la même »
    const carr = l.likely[0];
    await assert.rejects(sp.send(carr.key, { ...carr, amount: carr.amount }), (e) => e.status === 409 && e.maybe[0].id === 'old');
    sp.same(carr.key, 'old');
    l = await sp.list({ fresh: true });
    assert.strictEqual(l.likely.length, 0);
    const before = app.db.expenses.length;
    assert.strictEqual(app.db.expenses.length, before, 'C\'est la même : rien envoyé');

    // ignorer, remettre
    const cTrain = l.cards.find((c) => c.merchant === 'SNCF');
    assert.deepStrictEqual(sp.ignore([cTrain.key, 'inconnue']), { ignored: 1 });
    assert.ok(!(await sp.list()).cards.some((c) => c.key === cTrain.key));
    sp.undoIgnore(cTrain.key);
    assert.ok((await sp.list()).cards.some((c) => c.key === cTrain.key), 'remise');

    // le PDF lu au clic, le montant gardé
    const cRent = l.cards.find((c) => c.mails.includes(rent.id));
    assert.deepStrictEqual([cRent.amount, cRent.needsRead], [null, true]);
    assert.deepStrictEqual(await sp.readAmount(cRent.key), { amount: 625 });
    assert.deepStrictEqual(texts, [[rent.id, 'Quittance.pdf']]);
    const after = (await sp.list()).cards.find((c) => c.key === cRent.key);
    assert.deepStrictEqual([after.amount, after.needsRead], [625, false]);

    // la photo du reçu : réencodée en JPEG
    const cUber = l.cards.find((c) => c.merchant === 'Uber Eats');
    const r = await sp.send(cUber.key, { ...cUber, photo: true });
    assert.strictEqual(r.photo, 'ok');
    assert.match(app.db.photos[r.expense.id], /^data:image\/jpeg;base64,/);

    // une clé révoquée : dite dans Comptes
    const conf = JSON.parse(fs.readFileSync(path.join(dir, 'mes-depenses.json'), 'utf8'));
    conf.key = await require(repo + '/lib/secrets').protect('md_' + 'q'.repeat(43));
    fs.writeFileSync(path.join(dir, 'mes-depenses.json'), JSON.stringify(conf));
    const md3 = new MesDepenses({ dir });
    const sp3 = new S.Spending(vault, { dir, client: md3, found: () => found, own: () => own, now });
    const l3 = await sp3.list({ fresh: true });
    assert.match(l3.error, /n'accepte plus cette clé/);
    assert.strictEqual(md3.status().errorCode, 'auth');

    // ---------- 5. les routes : jamais à l'assistant, jamais la clé ----------
    const vaultDir = fs.mkdtempSync(path.join(scratch, 'mesdep-vault-'));
    fs.writeFileSync(path.join(vaultDir, 'Note.md'), '# Note\n');
    const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
    const api = async (method, p, body, headers = {}) => {
      const res = await fetch(srv.url + p, { method, headers: { 'X-Cortex': '1', 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
      const text = await res.text();
      return { status: res.status, text, ...(JSON.parse(text || '{}')) };
    };
    try {
      for (const [m, p] of [['GET', '/api/spending'], ['GET', '/api/spending/account'], ['POST', '/api/spending/account'], ['DELETE', '/api/spending/account'], ['POST', '/api/spending/send'], ['POST', '/api/spending/ignore'], ['POST', '/api/spending/unignore'], ['POST', '/api/spending/same'], ['POST', '/api/spending/read'], ['POST', '/api/spending/rescan']]) {
        assert.strictEqual((await api(m, p, m === 'GET' || m === 'DELETE' ? null : {}, { 'X-Cortex-Chat': 'c1' })).status, 403, `${m} ${p} refusée à l'assistant`);
      }
      assert.strictEqual((await api('GET', '/api/spending')).account.connected, false);
      assert.strictEqual((await api('POST', '/api/spending/account', { url: app.url, key: READ })).status, 400);
      const ok = await api('POST', '/api/spending/account', { url: app.url, key: WRITE });
      assert.deepStrictEqual([ok.status, ok.connected], [200, true]);
      assert.ok(!ok.text.includes(WRITE) && !(await api('GET', '/api/spending/account')).text.includes(WRITE), 'jamais la clé');
      const list = await api('GET', '/api/spending');
      assert.deepStrictEqual([list.status, list.account.connected, list.cards.length], [200, true, 0]);
      assert.strictEqual((await api('POST', '/api/spending/send', { key: 'mail:nulle' })).status, 404);
      assert.strictEqual((await api('DELETE', '/api/spending/account')).connected, false);
    } finally { srv.close(); srv.server.closeAllConnections?.(); }
  } finally { app.server.close(); }
  console.log('test_mes_depenses OK');
})().catch((e) => { console.error(e); process.exit(1); });
