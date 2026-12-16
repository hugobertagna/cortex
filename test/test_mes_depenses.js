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
    const sp = new S.Spending(vault, {
      dir, client: md, found: () => found, own: () => own,
      attachmentText: async (id, name) => { texts.push([id, name]); return 'Quittance\nTotal à payer 625,00 €'; },
      attachmentBytes: async () => require('sharp')({ create: { width: 900, height: 600, channels: 3, background: '#fff' } }).png().toBuffer(),
    });
    let l = await sp.list();
    assert.strictEqual(l.cards.length, 5, JSON.stringify(l.cards.map((c) => c.merchant)));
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
    const sp2 = new S.Spending(vault, { dir: dir2, client: md2, found: () => found, own: () => own });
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
    const sp3 = new S.Spending(vault, { dir, client: md3, found: () => found, own: () => own });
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
