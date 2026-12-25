// « Ajouter une dépense » (sans mail) : la phrase rapide (public/spend-parse.js), l'envoi (add, attach de
// lib/spending.js : même contrôle des doublons que les cartes, jamais deux fois même si la réponse se perd, le mail du
// même achat ne redevient pas une carte), la photo sans GPS, les routes refusées à l'assistant et permises en mode
// serveur, la fenêtre du PC et du téléphone dans Chromium (public/spend-add.js). Sur un faux Mes Dépenses, jamais le vrai.
/* global document, getComputedStyle, tabState -- dans page.evaluate, côté page */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { args: [repo, scratch], browserTrust, rawFetch } = require('./env');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const { mailItem } = require(repo + '/lib/items');
const S = require(repo + '/lib/spending');
const { MesDepenses } = require(repo + '/lib/mes-depenses');
const Parse = require(repo + '/public/spend-parse.js');

const CATS = ['Alimentation', 'Transport', 'Loisirs', 'Autre', 'Revenus', 'Bar/Soirée'].map((name) => ({ name }));

// ---------- 1. la phrase rapide ----------
function phrases() {
  const now = new Date(2026, 11, 22, 15, 0); // un mardi
  const wrong = [];
  const is = (text, amount, desc, date, category) => {
    const p = Parse.parseExpense(text, now, { categories: CATS });
    const want = { amount, desc, date, ...(category !== undefined ? { category } : {}) };
    for (const [k, v] of Object.entries(want)) if (p[k] !== v) wrong.push(`${text} : ${k} ${JSON.stringify(p[k])} au lieu de ${JSON.stringify(v)}`);
  };
  const T = '2026-12-22';
  is('café 2,50 hier', 2.5, 'Café', '2026-12-21', 'Alimentation');
  is('courses 34,20 Carrefour samedi', 34.2, 'Courses Carrefour', '2026-12-19', 'Alimentation');
  is('courses 34 Carrefour', 34, 'Courses Carrefour', T);
  is('2,50', 2.5, '', T, null);
  is('', null, '', T, null);
  is('espresso 1,80', 1.8, 'Espresso', T, 'Alimentation'); // « esso » n'est pas du carburant ici
  is('loisirs 12', 12, 'Loisirs', T, 'Loisirs'); // une catégorie dite par son nom
  is('machin 12', 12, 'Machin', T, null); // rien ne le dit : à choisir
  // le jour : le dernier passé, jamais le prochain
  is('resto 45 € mardi', 45, 'Resto', '2026-12-15');
  is('resto 45 € mercredi', 45, 'Resto', '2026-12-16');
  is('resto 12 lundi dernier', 12, 'Resto', '2026-12-21');
  is('bus 2,10 avant-hier', 2.1, 'Bus', '2026-12-20', 'Transport');
  is('train 31/12 42', 42, 'Train', '2025-12-31');
  is('ciné 9,50 le 12', 9.5, 'Ciné', '2026-12-12');
  is('ciné 9,50 le 28', 9.5, 'Ciné', '2026-11-28');
  is('café 1er décembre 2,10', 2.1, 'Café', '2026-12-01');
  is('j\'ai payé 12 € de pain il y a 3 jours', 12, 'Pain', '2026-12-19');
  // un jour à venir, impossible ou flou : à choisir
  for (const w of ['demain', 'dimanche prochain', 'le 31/02', 'la semaine dernière', '12/01/2027', 'hier samedi']) is(`resto 20,00 ${w}`, 20, 'Resto', null);
  // le montant : absent ou pas sûr → vide
  for (const w of ['2 cafés', '3 Kebab', '2 cafés à 2,50', 'pizza 2 x 9,50', 'menu 12 € ou 15 €', 'pain 2,50 café 3,10', 'ordi 1.234,50', 'café 2.505', 'jeu 2 en 1', 'lait 2 litres', 'ciné samedi 19']) assert.strictEqual(Parse.parseExpense(w, now, {}).amount, null, w);
  is('2 cafés 5,20', 5.2, '2 cafés', T);
  is('lait 1,5 l 3,20', 3.2, 'Lait 1,5 l', T);
  is('Fifa 26 69,99', 69.99, 'Fifa 26', T);
  is('loyer 1 200 €', 1200, 'Loyer', T);
  is('pain 2€50', 2.5, 'Pain', T);
  is('baguette 90 centimes', 0.9, 'Baguette', T);
  is('le 12 € pull', 12, 'Pull', T);
  is('ciné samedi 19 12,50', 12.5, 'Ciné', '2026-12-19');
  assert.deepStrictEqual(wrong, []);
  assert.ok(Parse.parseExpense('a'.repeat(5000) + ' 2,50', now).desc.length <= 60);
  const t0 = process.cpuUsage(); // the work of the reading: the clock also counted the other programs of the PC
  Parse.parseExpense('1 '.repeat(5000), now, { categories: CATS });
  const used = process.cpuUsage(t0);
  assert.ok((used.user + used.system) / 1000 < 500, 'une longue phrase ne bloque pas la page');
  assert.deepStrictEqual(['2,50', '2.5', '1 234,50 €', '2.505', '1.234,50', '', '-3', 'abc'].map(Parse.readAmount), [2.5, 2.5, 1234.5, null, null, null, null, null]);
}

// ---------- 2. l'envoi ----------
const ID = (n) => String(n).padStart(32, '0');
const typed = (more = {}) => ({ desc: 'Café', amount: '2,50', date: '2026-12-20', category: 'Alimentation', ...more });
async function setup(items = []) {
  const app = await fakeApp();
  const dir = fs.mkdtempSync(path.join(scratch, 'depmain-'));
  const client = new MesDepenses({ dir });
  await client.connect({ url: app.url, key: WRITE });
  const clock = { t: Date.parse('2026-12-22T15:00:00+01:00') };
  const vault = { items: new Map(items.map((it) => [it.id, it])) };
  const make = () => new S.Spending(vault, { dir, client, now: () => clock.t });
  return { app, db: app.db, dir, clock, vault, make, sp: make(), posts: () => app.db.seen.filter((r) => r.method === 'POST').length };
}
let uid = 0;
const mail = (from, subject, text, day) => mailItem({ uid: ++uid, to: [{ address: 'moi@gmail.com' }], messageId: `<d${uid}@x>`, from, subject, text, date: new Date(day + 'T12:00:00+01:00').toISOString() }, { id: 'a1', label: 'gmail' });
const old = (id, desc, amount, date, more = {}) => ({ id, desc, note: '', amount, category: 'Autre', date, myShare: null, ...more });

const cases = {
  'tous les champs, le montant débité et la part à côté': async ({ sp, db }) => {
    const r = await sp.add(ID(1), typed({ desc: 'Resto', amount: '45,00', note: 'anniversaire', shared: true, myShare: '15', sharedWith: 'Léa', eventId: 'ev1' }));
    const e = db.expenses[0];
    assert.deepStrictEqual([e.desc, e.amount, e.myShare, e.sharedWith, e.eventId, e.date, e.category], ['Resto', 45, 15, 'Léa', 'ev1', '2026-12-20', 'Alimentation']);
    assert.strictEqual(e.note, `anniversaire · réf. cortex ${S.typedRef(ID(1))}`);
    assert.strictEqual(r.expense.id, e.id);
    assert.ok(S.noteWithRef('x'.repeat(400), S.typedRef(ID(1))).length <= 280);
  },
  'l\'import de la banque la reconnaît': async ({ sp, db }) => {
    await sp.add(ID(1), typed({ amount: '34,99', shared: true, myShare: '10' }));
    const line = { amount: 34.99, date: '2026-12-29' }; // la règle de l'appli : au centime, à ±10 jours
    assert.ok(db.expenses.some((e) => Math.round(e.amount * 100) === Math.round(line.amount * 100) && Math.abs(Date.parse(e.date) - Date.parse(line.date)) <= 10 * 864e5));
  },
  'un doublon est montré avec sa raison, puis « Ajouter quand même »': async ({ sp, db, posts }) => {
    db.expenses.push(old('a', 'CB CAFE PAUL', 2.5, '2026-12-18'), old('b', 'Loyer', 600, '2026-12-20'));
    const no = await sp.add(ID(1), typed()).catch((e) => e);
    assert.deepStrictEqual([no.status, no.maybe.map((x) => x.id), no.maybe[0].why], [409, ['a'], ['même montant', 'même marchand', '2 jours d\'écart']]);
    assert.strictEqual(posts(), 0);
    db.expenses.push(old('c', 'Boisson', 2.5, '2026-12-21')); // arrivée entre-temps : redemandée
    assert.deepStrictEqual((await sp.add(ID(1), typed({ anyway: ['a'] })).catch((e) => e)).maybe.map((x) => x.id), ['c']);
    await sp.add(ID(1), typed({ anyway: ['a', 'c'] }));
    assert.strictEqual(posts(), 1);
  },
  'la part de l\'utilisateur, déjà saisie seule, ressemble': async ({ sp, db }) => {
    db.expenses.push(old('a', 'Remboursé à Léa', 15, '2026-12-19'));
    assert.deepStrictEqual((await sp.add(ID(1), typed({ desc: 'Resto', amount: '45', shared: true, myShare: '15' })).catch((e) => e)).maybe?.map((x) => x.id), ['a']);
  },
  'liste illisible ou appli en panne : rien ne part': async ({ sp, db, posts }) => {
    for (const list of [{ error: 'x' }, [{ id: 'a' }], 'page']) { db.list = list; await assert.rejects(sp.add(ID(1), typed()), /rien n'est proposé ni envoyé/); }
    db.list = null;
    assert.strictEqual(posts(), 0);
    await sp.add(ID(1), typed());
    assert.strictEqual(posts(), 1);
  },
  'double clic, puis nouvel essai : un seul envoi': async ({ sp, db }) => {
    const both = await Promise.allSettled([sp.add(ID(1), typed()), sp.add(ID(1), typed())]);
    assert.deepStrictEqual(both.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
    const r = await sp.add(ID(1), typed());
    assert.deepStrictEqual([r.already, r.differs, db.expenses.length], [true, false, 1]);
    assert.strictEqual((await sp.add(ID(1), typed({ amount: '3' }))).differs, true, 'corrigée depuis : la page le dit');
    assert.strictEqual(db.expenses.length, 1);
  },
  'deux saisies pareilles en même temps (PC et téléphone) : la seconde voit la première': async ({ sp, db }) => {
    const both = await Promise.allSettled([sp.add(ID(1), typed()), sp.add(ID(2), typed())]);
    assert.deepStrictEqual(both.map((x) => x.status), ['fulfilled', 'rejected']);
    assert.strictEqual(both[1].reason.maybe.length, 1);
    assert.strictEqual(db.expenses.length, 1);
  },
  'réponse perdue après l\'écriture : retrouvée par sa référence': async ({ sp, db }) => {
    db.fail = 'lost';
    const r = await sp.add(ID(1), typed());
    assert.deepStrictEqual([r.ok, r.expense.id, db.expenses.length], [true, db.expenses[0].id, 1]);
    assert.strictEqual((await sp.add(ID(1), typed())).already, true);
    assert.strictEqual(db.expenses.length, 1);
  },
  'réponse perdue de Cortex à la page, Cortex relancé, données perdues': async ({ sp, make, db, dir }) => {
    await sp.add(ID(1), typed());
    assert.strictEqual((await make().add(ID(1), typed())).already, true, 'relu dans spending.json');
    fs.unlinkSync(path.join(dir, 'spending.json'));
    assert.strictEqual((await make().add(ID(1), typed())).already, true, 'relu dans la note de Mes Dépenses');
    assert.strictEqual(db.expenses.length, 1);
  },
  'envoi coupé qui arrive en retard : jamais deux': async ({ sp, make, db, clock }) => {
    db.fail = 'late';
    assert.match((await sp.add(ID(1), typed()).catch((e) => e)).message, /n'a pas confirmé/);
    clock.t += 5000;
    assert.match((await make().add(ID(1), typed()).catch((e) => e)).message, /réessaie dans 55 s/, 'même après un redémarrage');
    db.arrive();
    clock.t += 5000;
    assert.strictEqual((await sp.add(ID(1), typed())).already, true);
    assert.strictEqual(db.expenses.length, 1);
  },
  'envoi coupé qui n\'arrive jamais : il repart une minute après': async ({ sp, db, clock }) => {
    for (const how of ['drop', 500]) {
      db.fail = how;
      assert.match((await sp.add(ID(how), typed({ amount: how === 500 ? '7' : '9' })).catch((e) => e)).message, /n'a pas confirmé/);
      clock.t += S.HOLD_MS + 1;
      assert.ok(!(await sp.add(ID(how), typed({ amount: how === 500 ? '7' : '9' }))).already);
    }
    assert.strictEqual(db.expenses.length, 2);
  },
  'refusée par l\'appli : on corrige et on renvoie tout de suite': async ({ sp, db }) => {
    db.fail = 400;
    await assert.rejects(sp.add(ID(1), typed()), /Mes Dépenses refuse/);
    await sp.add(ID(1), typed());
    assert.strictEqual(db.expenses.length, 1);
  },
  'vérifié avant l\'envoi': async ({ sp, posts }) => {
    for (const [bad, why] of [[{ amount: '' }, /Montant/], [{ amount: '2.505' }, /Montant/], [{ amount: '0' }, /Montant/], [{ desc: ' ' }, /nom/], [{ category: 'Inconnue' }, /Catégorie/], [{ date: '2026-02-31' }, /Date/], [{ eventId: 'zz' }, /Événement/], [{ shared: true }, /ta part/], [{ shared: true, myShare: '3' }, /part/]]) {
      await assert.rejects(sp.add(ID(1), typed(bad)), why, JSON.stringify(bad));
    }
    for (const id of [undefined, '', 'court', '../../../../../../x', 'x'.repeat(100)]) await assert.rejects(sp.add(id, typed()), /Saisie illisible/);
    assert.strictEqual(posts(), 0);
  },
  'le mail du même achat ne redevient pas une carte': async ({ sp, vault, db }) => {
    await sp.add(ID(1), typed({ desc: 'Courses Carrefour', amount: '34,20', date: '2026-12-19' }));
    const add = (...a) => { const it = mail(...a); vault.items.set(it.id, it); return it; };
    const shop = { name: 'Carrefour', address: 'drive@carrefour.fr' };
    add(shop, 'Votre facture n° FA-100200', 'Total TTC : 34,20 €', '2026-12-20');
    let l = await sp.list({ fresh: true });
    assert.deepStrictEqual([l.cards.length, l.likely.length, l.older], [0, 0, 0], 'ni carte, ni « probablement »');
    // un autre nom : dans le doute, à part, jamais proposée comme nouvelle
    await sp.add(ID(2), typed({ desc: 'Cadeau', amount: '18,00', date: '2026-12-19' }));
    add({ name: 'Boutique Mangas', address: 'shop@mangas-store.com' }, 'Confirmation de votre achat', 'Total : 18,00 €', '2026-12-19');
    l = await sp.list({ fresh: true });
    assert.deepStrictEqual([l.cards.length, l.likely.map((c) => c.merchant)], [0, ['Boutique Mangas']]);
    // un second achat au même prix chez le même marchand reste une dépense à ajouter
    add(shop, 'Votre facture n° FA-900123', 'Total TTC : 34,20 €', '2026-12-21');
    l = await sp.list({ fresh: true });
    assert.strictEqual([...l.cards, ...l.likely].filter((c) => c.merchant === 'Carrefour').length, 1, 'rien de caché à tort');
    assert.strictEqual(db.expenses.length, 2);
  },
  'le budget de chaque mois, pour changer de date pendant la saisie': async ({ sp, db }) => {
    db.expenses.push(old('a', 'x', 30, '2026-11-02', { category: 'Alimentation' }), old('b', 'y', 40, '2026-12-02', { category: 'Alimentation', myShare: 10 }));
    const f = await sp.form();
    assert.deepStrictEqual(f.spent, { '2026-11': { Alimentation: 30 }, '2026-12': { Alimentation: 10 } });
    assert.ok(f.categories.some((c) => c.name === 'Alimentation' && c.budget === 200) && f.events.length === 1 && !JSON.stringify(f).includes(WRITE));
    db.list = 'illisible';
    assert.match((await sp.form({ fresh: true })).error, /rien n'est proposé/);
  },
};

// une photo comme un téléphone la prend : le lieu, l'appareil, tournée par son EXIF
const sharp = require('sharp');
const gpsPhoto = (w = 1200, h = 800) => sharp({ create: { width: w, height: h, channels: 3, background: '#c96' } })
  .withExif({ IFD0: { Make: 'Pomme', Model: 'Telephone 15' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '48/1 51/1 2400/100' } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
async function cleanJpeg(data) {
  assert.match(data, /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/);
  assert.ok(data.length <= 1_500_000, 'sous la limite de l\'appli');
  const buf = Buffer.from(data.split(',')[1], 'base64');
  const meta = await sharp(buf).metadata();
  assert.deepStrictEqual([meta.format, meta.exif, meta.xmp, meta.iptc], ['jpeg', undefined, undefined, undefined], 'ni EXIF ni GPS');
  assert.ok(!buf.includes(Buffer.from('Pomme')));
  return meta;
}
cases['la photo du ticket : jointe sans GPS, refusée sans perdre la dépense'] = async ({ sp, db }) => {
  const photo = await gpsPhoto();
  assert.ok((await sharp(photo).metadata()).exif.includes(Buffer.from('Pomme')), 'la photo d\'essai a ses métadonnées');
  await assert.rejects(sp.attach(ID(1), photo), /pas encore dans Mes Dépenses/);
  const { expense } = await sp.add(ID(1), typed());
  await assert.rejects(sp.attach(ID(1), Buffer.from('pas une photo du tout')), (e) => e.status === 415 && /n'est pas une photo/.test(e.message));
  await assert.rejects(sp.attach(ID(1), Buffer.alloc(16 * 1048576, 1)), (e) => e.status === 413 && /trop lourde/.test(e.message));
  db.failPhoto = true;
  await assert.rejects(sp.attach(ID(1), photo), /Mes Dépenses refuse/);
  db.failPhoto = false;
  assert.deepStrictEqual([db.expenses.length, db.photos], [1, {}], 'la dépense est là, sans photo');
  await sp.attach(ID(1), photo);
  const meta = await cleanJpeg(db.photos[expense.id]);
  assert.ok(meta.height > meta.width, 'remise droite');
  // un ticket plein de détails, plus lourd que ce que l'appli accepte : réduit
  const noise = await sharp(require('crypto').randomBytes(3000 * 3000 * 3), { raw: { width: 3000, height: 3000, channels: 3 } }).jpeg({ quality: 80 }).toBuffer();
  await sp.attach(ID(1), noise);
  await cleanJpeg(db.photos[expense.id]);
};

// ---------- 3. les routes ----------
const post = (srv, p, body, headers = {}) => fetch(srv.url + p, { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const start = (opts = {}) => {
  const vaultDir = fs.mkdtempSync(path.join(scratch, 'depmain-vault-'));
  fs.writeFileSync(path.join(vaultDir, 'Note.md'), '# Note\n');
  return require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {}, ...opts });
};
const stop = (srv) => { srv.close(); srv.server.closeAllConnections?.(); };
async function routes() {
  const app = await fakeApp();
  const srv = await start();
  try {
    assert.deepStrictEqual((await (await fetch(srv.url + '/api/spending/form', { headers: { 'X-Cortex': '1' } })).json()).account.connected, false);
    await post(srv, '/api/spending/account', { url: app.url, key: WRITE });
    for (const [m, p] of [['GET', '/api/spending/form'], ['POST', '/api/spending/add'], ['POST', '/api/spending/photo']]) {
      const r = await fetch(srv.url + p, { method: m, headers: { 'X-Cortex': '1', 'X-Cortex-Chat': 'c1', 'Content-Type': 'application/json' }, body: m === 'POST' ? JSON.stringify({ id: ID(1), ...typed() }) : undefined });
      assert.strictEqual(r.status, 403, p + ' refusée à l\'assistant');
      assert.strictEqual((await rawFetch(srv.url + p, { method: m })).status, 401, p + ' sans le secret du lancement');
    }
    assert.strictEqual(app.db.expenses.length, 0);
    const res = await post(srv, '/api/spending/add', { id: ID(1), ...typed() });
    const text = await res.text();
    assert.ok(res.status === 200 && !text.includes(WRITE), text);
    app.db.expenses.push(old('z', 'Café', 2.5, '2026-12-20'));
    const dup = await post(srv, '/api/spending/add', { id: ID(2), ...typed() });
    assert.deepStrictEqual([dup.status, (await dup.json()).maybe.length], [409, 2]);
    const big = await post(srv, '/api/spending/photo', { id: ID(1), data: 'A'.repeat(21 * 1048576) });
    assert.deepStrictEqual([big.status, (await big.json()).error], [413, 'Photo trop lourde : 15 Mo au plus.']);
    assert.strictEqual((await post(srv, '/api/spending/photo', { id: ID(1), data: 'data:image/jpeg;base64,' + (await gpsPhoto()).toString('base64') })).status, 200);
    await cleanJpeg(app.db.photos.x1);
    assert.strictEqual(require(repo + '/server').pcOnly('POST', '/api/spending/add'), false, 'permise au téléphone (mode serveur)');
    assert.strictEqual(require(repo + '/server').serverOff('POST', '/api/spending/photo'), false);
  } finally { stop(srv); app.server.close(); }
}

// ---------- 4. la fenêtre : PC et téléphone, clair et sombre (Chromium) ----------
async function onScreen() {
  let pw;
  let chrome;
  try { pw = require('./browser'); chrome = await pw.chromium.launch(); } catch (e) {
    if (process.env.CORTEX_TEST_BROWSER === '1') throw e;
    console.log('Chromium absent : fenêtre non vérifiée à l\'écran');
    return;
  }
  const photoFile = path.join(scratch, 'ticket.jpg');
  fs.writeFileSync(photoFile, await gpsPhoto(3000, 2000));
  const fakeFile = path.join(scratch, 'faux.png');
  fs.writeFileSync(fakeFile, 'pas une image');
  const ago = (n) => { const d = new Date(); return Parse.ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n)); };
  try {
    for (const [phone, theme] of [[false, 'dark'], [false, 'light'], [true, 'dark'], [true, 'light']]) {
      const where = `${phone ? 'telephone' : 'pc'}-${theme}`;
      const app = await fakeApp();
      const { db } = app;
      const srv = await start();
      const ctx = await chrome.newContext({ ...(phone ? pw.devices['iPhone 13'] : { viewport: { width: 1440, height: 900 } }), colorScheme: theme });
      try {
        await browserTrust(ctx, srv);
        await ctx.addInitScript((t) => localStorage.setItem('cortexTheme', t), theme);
        const page = await ctx.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        const button = phone ? '[data-spend-add]' : '#frameMenu [role=menuitem]:has-text("Ajouter une dépense")';
        const box = page.locator(phone ? '#spendBox' : '#spendAddModal');
        const load = async () => {
          await page.goto(srv.url + (phone ? '/m.html' : '/'), { waitUntil: 'load' });
          if (phone) { await page.click('#today'); await page.waitForSelector('#day .c-page:not([aria-busy])'); return; }
          // started: its start ends on the home screen, which would cover « Argent » opened too early
          await page.waitForFunction(() => typeof tabState !== 'undefined' && tabState.ready);
        };
        // pas branché : pas de bouton
        const asked = page.waitForResponse(/\/api\/spending(\/form)?$/);
        await load();
        await (await asked).finished();
        await page.waitForTimeout(100);
        const press = async () => { if (!phone) await page.click('#acPlus'); await page.click(button); };
        if (!phone) { await page.click('#actSpend'); await page.click('#acPlus'); }
        assert.strictEqual(await page.locator(button).filter({ visible: true }).count(), 0, where + ' : pas de bouton sans Mes Dépenses');
        await post(srv, '/api/spending/account', { url: app.url, key: WRITE });
        db.expenses.push({ ...old('s', 'Marché', 150, ago(0)), category: 'Alimentation' });
        await load();
        if (!phone) await page.click('#actSpend');
        await press();
        const f = (n) => box.locator(`[name=${n}]`);
        const go = box.locator('.spa-form [type=submit]');
        await box.locator('[name=category] option', { hasText: 'Alimentation' }).waitFor({ state: 'attached' });
        assert.ok(!(await f('category').textContent()).includes('Revenus'));
        assert.strictEqual(await f('date').inputValue(), ago(0), 'la date du jour');

        // la phrase remplit, Entrée n'envoie pas ; un champ touché reste
        await f('phrase').fill('café 62,50 hier');
        assert.deepStrictEqual([await f('amount').inputValue(), await f('desc').inputValue(), await f('date').inputValue(), await f('category').inputValue()], ['62,50', 'Café', ago(1), 'Alimentation']);
        await f('date').fill(ago(0));
        await f('phrase').press('Enter');
        assert.ok(await go.evaluate((b) => b === document.activeElement), 'Entrée mène au bouton');
        assert.strictEqual(db.expenses.length, 1, 'rien ne part sans le clic');
        assert.match(await box.locator('.sp-bud').textContent(), /Alimentation : 212,50.*sur 200,00.*budget dépassé/, 'le budget du mois');
        await f('phrase').fill('café');
        assert.deepStrictEqual([await f('amount').inputValue(), await f('date').inputValue()], ['', ago(0)], 'montant absent : vide ; la date touchée reste');
        await go.click();
        assert.match(await box.locator('.spa-msg').textContent(), /Il manque le montant/);
        await f('phrase').fill('café 62,50');

        // partagée : la part est tapée, jamais devinée
        await box.locator('.sp-check').click();
        await go.click();
        assert.match(await box.locator('.spa-msg').textContent(), /ta part/);
        await f('myShare').fill('20');
        await f('sharedWith').fill('Léa');
        assert.match(await box.locator('.sp-bud').textContent(), /170,00/);
        const seen = await box.evaluate((b) => ({ over: b.scrollWidth > b.clientWidth + 1, bg: getComputedStyle(b.querySelector('.sheet, .acc-box')).backgroundColor, fg: getComputedStyle(b.querySelector('.spa-form')).color }));
        assert.strictEqual(seen.over, false, where + ' : rien ne dépasse en largeur');
        const light = (c) => c.match(/[\d.]+/g).slice(0, 3).reduce((a, v) => a + Number(v), 0) / 3 > 128;
        assert.deepStrictEqual([light(seen.bg), light(seen.fg)], [theme === 'light', theme !== 'light'], where + ' : ' + JSON.stringify(seen));
        await page.screenshot({ path: path.join(scratch, `depense-${where}.png`) });

        // un doublon : montré avec sa raison, ce qui est tapé reste
        db.expenses.push(old('d', 'Café Paul', 62.5, ago(2)));
        await go.click();
        await box.locator('[data-sp-same="d"]').waitFor();
        assert.match(await box.locator('.sp-like').textContent(), /Café Paul.*même montant, même marchand, 2 jours d'écart/s);
        assert.deepStrictEqual([await f('amount').inputValue(), await f('sharedWith').inputValue(), (await go.textContent()).trim()], ['62,50', 'Léa', 'Ajouter quand même']);
        await page.screenshot({ path: path.join(scratch, `depense-doublon-${where}.png`) });

        // fermée puis rouverte : la saisie est là
        if (phone) await page.goBack(); else await page.keyboard.press('Escape');
        await box.waitFor({ state: 'hidden' });
        await press();
        assert.strictEqual(await f('amount').inputValue(), '62,50');

        // la photo, puis une réponse perdue entre la page et Cortex : un second clic n'ajoute rien de plus
        await box.locator(`[data-spa-file=${phone ? 'camera' : 'gallery'}]`).setInputFiles(photoFile);
        await box.locator('.spa-pic').waitFor();
        await page.route('**/api/spending/add', async (r) => { await r.fetch(); await r.abort(); }, { times: 1 });
        const n = db.expenses.length;
        await go.click();
        await box.locator('.spa-msg').waitFor();
        assert.strictEqual(db.expenses.length, n + 1, 'partie, mais la page ne le sait pas');
        assert.strictEqual(await f('amount').inputValue(), '62,50', 'la saisie reste');
        await go.click();
        await box.waitFor({ state: 'hidden' });
        assert.strictEqual(db.expenses.length, n + 1, 'jamais deux fois');
        const e = db.expenses[n];
        assert.deepStrictEqual([e.amount, e.myShare, e.sharedWith, e.date], [62.5, 20, 'Léa', ago(0)]);
        await cleanJpeg(db.photos[e.id]);

        // « C'est la même » : rien n'est ajouté ; une photo refusée : la dépense est là, l'écran le dit, on réessaie
        await press();
        assert.strictEqual(await f('amount').inputValue(), '', 'une nouvelle saisie');
        await f('phrase').fill('café 62,50');
        await go.click();
        await box.locator('[data-sp-same]').first().click();
        await box.waitFor({ state: 'hidden' });
        assert.strictEqual(db.expenses.length, n + 1);
        await press();
        await f('phrase').fill('ciné 9,30');
        await box.locator('[data-spa-file=gallery]').setInputFiles(fakeFile);
        await box.locator('.spa-pic').waitFor();
        await go.click();
        await box.locator('.spa-after').waitFor();
        assert.match(await box.locator('.spa-after').textContent(), /La dépense est dans Mes Dépenses\..*La photo n'est pas jointe : Ce fichier n'est pas une photo/s);
        assert.strictEqual(db.expenses.length, n + 2);
        await page.screenshot({ path: path.join(scratch, `depense-photo-${where}.png`) });
        await box.locator('[data-spa-file=gallery]').setInputFiles(photoFile);
        await box.waitFor({ state: 'hidden' });
        assert.ok(db.photos[db.expenses[n + 1].id], 'une autre image, jointe à la même dépense');
        assert.strictEqual(db.expenses.length, n + 2);
        assert.deepStrictEqual(errors, [], where);
      } finally { await ctx.close(); stop(srv); app.server.close(); }
    }
  } finally { await chrome.close(); }
}

(async () => {
  phrases();
  const wrong = [];
  for (const [name, run] of Object.entries(cases)) {
    const s = await setup();
    try { await run(s); } catch (e) { wrong.push(`  ${name} : ${String(e.message).split('\n').slice(0, 6).join(' | ')}`); } finally { s.app.server.close(); }
  }
  assert.ok(!wrong.length, `${wrong.length} cas sur ${Object.keys(cases).length} :\n${wrong.join('\n')}`);
  await routes();
  await onScreen();
  console.log('test_depense_main OK');
})().catch((e) => { console.error(e); process.exit(1); });
