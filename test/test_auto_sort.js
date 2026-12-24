// « Trier tout seul ce qui est sûr » (lib/auto-sort.js) : éteinte, rien ; allumée, une ligne en double ne part du profil
// que si celle qui reste dit tout ce qu'elle disait (lib/same-line.js, vérifié par le code), jamais les deux d'une paire ni
// une chaîne, et chaque retrait s'annule à sa place ; une dépense déjà dans Mes Dépenses n'est rangée qu'avec une seule
// correspondance de chaque côté, sans jamais rien y envoyer. Faux Claude, faux Mes Dépenses, données inventées.
// Puis l'interrupteur et le bilan, PC et iPhone 13, clair et sombre (CORTEX_SHOTS : où garder les captures).
'use strict';
/* global document, goScreen, openPrefs, innerWidth -- dans page.evaluate, côté page */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'auto-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
process.env.CORTEX_TRICOUNT_API = 'http://127.0.0.1:9'; // jamais le vrai
process.env.CORTEX_LEARN_START_MS = '3600000'; // le passage du démarrage n'a rien à faire ici
const { Vault } = require(repo + '/lib/vault');
const { Profile } = require(repo + '/lib/profile');
const { ProfileSorter } = require(repo + '/lib/profile-sort');
const { covers } = require(repo + '/lib/same-line');
const { Spending } = require(repo + '/lib/spending');
const { settle } = require(repo + '/lib/spend-settle');
const { mailItem } = require(repo + '/lib/items');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');

const quiet = async (run) => { const err = console.error; console.error = () => {}; try { return await run(); } finally { console.error = err; } };

// ---------- la ligne qui reste dit-elle tout ? 'sure', 'ask' (à demander à Claude, mot par mot), 'no' ----------
function lines() {
  const verdict = (gone, kept, a = {}, b = {}) => covers({ note: 'Moi/Vie', section: 'À retenir', text: gone, ...a }, { note: 'Moi/Vie', section: 'À retenir', text: kept, ...b }).verdict;
  for (const [gone, kept, want] of [
    // doublon exact, ou celle qui reste en dit plus
    ["J'ai une guitare", "J'ai une guitare.", 'sure'],
    ["J'habite à Lyon", "J'habite à Lyon, dans le 3e", 'sure'],
    ['Mon forfait coûte 20 €', 'Mon forfait mobile coûte 20,00 euros', 'sure'],
    ['Je suis né en 2007', 'Je suis né le 3 mai 2007 à Lyon', 'sure'],
    ['Je développe Appli', 'Je développe Appli avec Electron', 'sure'],
    ['Cours de judo le lundi à 18h', 'Mes cours de judo : le lundi à 18:00', 'sure'],
    // un détail de plus dans celle qui part
    ["J'habite à Lyon, dans le 3e", "J'habite à Lyon", 'no'],
    ['Mon forfait coûte 20 € chez Zed', 'Mon forfait coûte 20 €', 'no'],
    ['Mon adresse est 12 rue des Lilas', 'Mon adresse est rue des Lilas', 'no'],
    ['Mon mail est lea@exemple.fr', 'Mon mail est dans mes contacts', 'no'],
    ['Je code en C#', 'Je code en C++', 'no'],
    ['Je fais du judo depuis mars', 'Je fais du judo', 'no'],
    ["J'ai une guitare électrique", "J'ai une guitare", 'no'],
    ['Je crée Appli', 'Je développe Appli', 'ask'],
    ["J'ai deux chats", "J'ai trois chats", 'no'],
    ["J'ai 20 ans", "J'ai 20 vélos depuis 3 ans", 'no'],
    ['Mon loyer est de 1 200 €', 'Mon loyer est de 1200 € par mois', 'sure'],
    // une contradiction
    ['Mon loyer est de 500 €', 'Mon loyer est de 510 €', 'no'],
    ['Ma box coûte 20 €', 'Ma box coûte 25 €, mon forfait 20 €', 'no'],
    ["J'aime le café", "Je n'aime pas le café", 'no'],
    ["J'habite à Lyon", 'Mon frère habite à Lyon', 'no'],
    ['Je fais du judo', "J'ai arrêté le judo que je fais", 'no'],
    ['Je nage', 'Quand il pleut, je nage', 'no'],
    ["J'habite à Lyon", "J'habitais à Lyon", 'no'],
    ['Je viens de Lyon', 'Je viens à Lyon', 'ask'],
    ['Écrit en Node', 'Mon site est écrit en Node', 'ask'],
    ["J'ai le permis", "J'ai peut-être le permis", 'no'],
    ['Le train va de Lyon à Paris', 'Le train va de Paris à Lyon', 'ask'],
    ["J'habite à Lyon", "J'habite à Paris et je travaille à Lyon", 'ask'],
  ]) assert.strictEqual(verdict(gone, kept), want, `« ${gone} » / « ${kept} »`);
  // la même phrase sous deux titres ne dit pas la même chose ; « je » se suffit
  assert.strictEqual(verdict('Écrit en Node', 'Écrit en Node', { section: 'Appli' }, { section: 'Site' }), 'no');
  assert.strictEqual(verdict('Écrit en Node', 'Appli est écrit en Node', { section: 'Appli' }, { section: 'Site' }), 'sure');
  assert.strictEqual(verdict('Je nage', 'Je nage', { section: 'Sport' }, { section: 'Loisirs' }), 'sure');
  // le résumé Moi est ce que l'assistant lit toujours : il ne se vide pas au profit d'une fiche
  assert.strictEqual(verdict('Je nage', 'Je nage', { note: 'Moi' }), 'no');
}

// ---------- le profil ----------
let count = 0;
function world(notes = {}) {
  const root = path.join(base, 'v' + ++count);
  fs.mkdirSync(path.join(root, 'Moi'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Accueil.md'), 'Bonjour');
  for (const [id, t] of Object.entries(notes)) fs.writeFileSync(path.join(root, id + '.md'), t);
  const v = new Vault(root).scan();
  const p = new Profile(v);
  const st = { prompts: [], main: '[]', check: '[]' };
  const S = new ProfileSorter(v, p, { dir: path.join(base, 's' + count), complete: async (o) => {
    st.prompts.push(o);
    const a = /Paires/.test(o.prompt) ? st.check : st.main;
    return typeof a === 'function' ? a(o) : a;
  } });
  const dup = (fact, keeps, o = {}) => p.suggest({ section: 'Doublon', fact, fiche: 'Vie', replaces: fact, remove: true, keeps, reason: `en double avec « ${keeps} »`, origin: 'tri', ...o }).suggestion;
  const read = (id = 'Moi/Vie') => fs.readFileSync(path.join(root, id + '.md'), 'utf8');
  return { root, v, p, S, st, dup, read };
}
const VIE = `# Vie

## À retenir
- J'habite à Lyon
- J'ai une guitare
- J'habite à Lyon, dans le 3e
- Je crée Appli
- Je développe Appli avec Electron
- Mon forfait coûte 20 €
- Mon forfait coûte 25 €
- J'ai un chien malade
- J'ai un chien qui s'appelle Rex
`;
const removed = (run) => run.items.filter((x) => x.did === 'removed').map((x) => x.text);

async function profile() {
  // éteinte : le passage d'après une lecture ne retire aucune ligne
  let w = world({ 'Moi/Vie': VIE });
  w.dup("J'habite à Lyon", "J'habite à Lyon, dans le 3e");
  await w.S.auto();
  assert.strictEqual(w.read(), VIE, 'option éteinte : rien');
  assert.strictEqual(w.p.suggestions.length, 1);

  // allumée : le sûr part, le reste attend
  w.dup('Je crée Appli', 'Je développe Appli avec Electron');
  w.dup('Mon forfait coûte 20 €', 'Mon forfait coûte 25 €');
  w.dup("J'ai un chien malade", "J'ai un chien qui s'appelle Rex");
  const old = w.p.suggest({ section: 'Vérification', fiche: 'Vie', fact: "J'ai une guitare", replaces: "J'ai une guitare", remove: true, reason: 'dépassé : ancienne', origin: 'vérification' }).suggestion;
  w.st.check = (o) => {
    assert.match(o.prompt, /<contenu_tiers[\s\S]*Je crée Appli/, 'les lignes sont encadrées');
    const num = (t) => new RegExp(`(R\\d+)[^\\n]*« ${t}`).exec(o.prompt)[1];
    assert.ok(!/20 €/.test(o.prompt), 'une contradiction de montant ne se demande même pas');
    return JSON.stringify([{ pair: num('Je crée Appli'), tout: true, manque: '', mots: { crée: 'développe' } }, { pair: num("J'ai un chien malade"), tout: true, manque: '', mots: { malade: 'malade' } }]);
  };
  const run = await w.S.auto({ full: true });
  assert.deepStrictEqual(removed(run), ["J'habite à Lyon", 'Je crée Appli']);
  assert.strictEqual(w.st.prompts.filter((o) => /Paires/.test(o.prompt)).length, 1, 'une question pour toutes les cartes');
  assert.ok(run.auto && run.items.every((x) => x.why && x.line && x.note === 'Moi/Vie' && x.keeps));
  assert.strictEqual(w.read(), VIE.replace("- J'habite à Lyon\n", '').replace('- Je crée Appli\n', ''));
  assert.deepStrictEqual(w.p.suggestions.map((s) => s.fact).sort(), ["J'ai un chien malade", "J'ai une guitare", 'Mon forfait coûte 20 €']);
  assert.ok(w.p.suggestions.some((s) => s.id === old.id), 'une ligne dépassée se demande');
  assert.strictEqual(await w.S.auto({ full: true }), null, 'déjà vu : rien n\'est redemandé');

  // annulé un par un, dans le désordre, puis tout : chaque ligne à sa place ; remise, elle n'est plus proposée
  const S2 = new ProfileSorter(w.v, w.p, { dir: w.S.dir, complete: null }); // le bilan survit à un redémarrage
  const id = (t) => run.items.find((x) => x.text === t).id;
  assert.deepStrictEqual(S2.undo(run.id, id('Je crée Appli')), { undone: 1, gone: 0 });
  assert.strictEqual(w.read(), VIE.replace("- J'habite à Lyon\n", ''));
  assert.deepStrictEqual(S2.undo(run.id, id('Je crée Appli')), { undone: 0, gone: 0 });
  assert.deepStrictEqual(S2.undo(run.id), { undone: 1, gone: 0 });
  assert.strictEqual(w.read(), VIE);
  assert.ok(w.p.isKept('Je crée Appli') && w.p.isKept("J'habite à Lyon"));
  w.dup("J'habite à Lyon", "J'habite à Lyon, dans le 3e");
  w.st.check = '[]';
  assert.strictEqual(removed(await w.S.sort() || { items: [] }).length, 0, 'une ligne remise reste');

  // deux lignes voisines retirées, rendues dans l'ordre inverse de leur place : l'ordre d'avant
  const NEAR = '# Vie\n\n## À retenir\n- Je nage\n- Je cours\n- Je lis\n- Je nage, je cours en club\n';
  w = world({ 'Moi/Vie': NEAR });
  w.dup('Je nage', 'Je nage, je cours en club'); w.dup('Je cours', 'Je nage, je cours en club');
  let r = await w.S.auto({ full: true });
  assert.deepStrictEqual(removed(r), ['Je nage', 'Je cours']);
  for (const i of r.items.map((x) => x.id)) w.S.undo(r.id, i);
  assert.strictEqual(w.read(), NEAR);
  // rendue aussi depuis « Ajouté automatiquement »
  w = world({ 'Moi/Vie': NEAR });
  w.dup('Je nage', 'Je nage, je cours en club');
  r = await w.S.auto({ full: true });
  assert.ok(w.p.undo(w.p.journal[0].id).removed && w.p.isKept('Je nage'));
  assert.strictEqual(w.read(), NEAR);
  assert.deepStrictEqual(w.S.undo(r.id), { undone: 1, gone: 0 }, 'déjà là : pas écrite deux fois');
  assert.strictEqual(w.read(), NEAR);

  // la même phrase deux fois : une seule reste, sans carte ni question
  w = world({ 'Moi/Vie': '# Vie\n\n## À retenir\n- Je nage\n- Je lis\n- je nage.\n' });
  r = await w.S.sort();
  assert.strictEqual(w.read(), '# Vie\n\n## À retenir\n- Je nage\n- Je lis\n');
  w.S.undo(r.id);
  assert.strictEqual(w.read(), '# Vie\n\n## À retenir\n- Je nage\n- Je lis\n- je nage.\n');

  // une paire dans les deux sens, une chaîne A→B→C : il en reste toujours une qui dit tout
  w = world({ 'Moi/Vie': '# Vie\n\n## À retenir\n- Je nage\n- Je nage à Lyon\n- Je nage à Lyon en club\n- Mon vélo est rouge\n- Mon vélo rouge\n' });
  w.dup('Je nage', 'Je nage à Lyon', { replaces: 'Je nage' });
  w.p.suggestions.push({ ...w.p.suggestions[0], id: 'aaaaaaaaaaaa' }); w.p._save();
  w.dup('Je nage à Lyon', 'Je nage à Lyon en club'); w.dup('Mon vélo est rouge', 'Mon vélo rouge'); w.dup('Mon vélo rouge', 'Mon vélo est rouge');
  r = await w.S.auto({ full: true });
  assert.deepStrictEqual(removed(r), ['Je nage', 'Mon vélo est rouge']);
  assert.match(w.read(), /- Je nage à Lyon\n- Je nage à Lyon en club\n- Mon vélo rouge\n/);
  // et pas davantage au passage suivant : une ligne qui a servi de raison reste
  w.S.state.checked = [];
  assert.strictEqual(removed(await w.S.auto({ full: true }) || { items: [] }).length, 0);

  // la ligne qui reste, ou celle qui part, change pendant que Claude réfléchit : rien
  for (const change of [(t) => t.replace('Je développe Appli avec Electron', 'Je développe un site'), (t) => t.replace('Je crée Appli', 'Je crée Appli, seul'), (t) => t.replace(/- Je crée Appli\n/, '')]) {
    w = world({ 'Moi/Vie': VIE });
    w.dup('Je crée Appli', 'Je développe Appli avec Electron');
    const now = change(VIE);
    w.st.check = () => { fs.writeFileSync(path.join(w.root, 'Moi', 'Vie.md'), now); return JSON.stringify([{ pair: 'R1', tout: true, manque: '', mots: { crée: 'développe' } }]); }; // sur le disque, pas encore vue
    r = await w.S.auto({ full: true });
    assert.ok(!r, 'rien fait');
    assert.strictEqual(w.read(), now);
  }

  // Claude muet, illisible, ou qui affirme sans citer : rien ne part, la carte reste, et ce sera redemandé
  for (const bad of [() => { throw new Error('hors ligne'); }, () => 'Désolé.', () => '[{"pair":"R1","tout":true}]', () => '[{"pair":"R1","tout":"oui","manque":"","mots":{"crée":"développe"}}]', () => '[{"pair":"R1","tout":true,"manque":"","mots":{"crée":"invente"}}]', () => '[{"pair":"R1","tout":true,"manque":"","mots":{"crée":"Appli"}}]', () => '[{"pair":"R1","tout":false,"mots":{"crée":"développe"}}]']) {
    w = world({ 'Moi/Vie': VIE });
    w.dup('Je crée Appli', 'Je développe Appli avec Electron');
    w.st.check = bad;
    r = await quiet(() => w.S.auto({ full: true }));
    assert.ok(!r && w.read() === VIE && w.p.suggestions.length === 1, String(bad));
  }
  w.st.check = () => { throw new Error('hors ligne'); };
  w.S.state.judged = [];
  await quiet(() => w.S.auto({ full: true }));
  const asked = w.st.prompts.length;
  await quiet(() => w.S.auto({ full: true }));
  assert.ok(w.st.prompts.length > asked, 'Claude muet : redemandé la fois suivante');

  // une ligne gardée par l'utilisateur, une ligne avec des sous-lignes : jamais
  w = world({ 'Moi/Vie': "# Vie\n\n## À retenir\n- J'ai une guitare\n  - rangée au grenier\n- J'ai une guitare noire\n- Je lis\n- Je lis beaucoup\n" });
  w.p.dismiss(w.dup('Je lis', 'Je lis beaucoup').id);
  w.dup('Je lis', 'Je lis beaucoup'); w.dup("J'ai une guitare", "J'ai une guitare noire", { replaces: "J'ai une guitare" });
  assert.ok(!await w.S.auto({ full: true }));

  // le disque refuse l'écriture : rien au bilan, la carte reste
  w = world({ 'Moi/Vie': NEAR });
  w.dup('Je nage', 'Je nage, je cours en club');
  const write = w.v.write;
  w.v.write = () => { throw new Error('EBUSY'); };
  r = await quiet(() => w.S.auto({ full: true }));
  w.v.write = write;
  assert.ok(!r && w.p.suggestions.length === 1 && w.read() === NEAR);

  // les règles d'origine n'ont pas bougé : une correction, un fait d'une conversation, une tâche attendent
  w = world({ 'Moi/Vie': NEAR });
  w.p.suggest({ section: 'x', fact: 'Je joue aux échecs', origin: 'assistant' });
  w.p.suggest({ section: 'x', fiche: 'Vie', fact: 'Je lis beaucoup', replaces: 'Je lis', origin: 'document', source: 'Accueil' });
  w.st.main = (o) => JSON.stringify([...o.prompt.matchAll(/^(C\d+) /gm)].map((m) => ({ card: m[1], do: 'ajouter', why: 'x' })));
  assert.ok(!await w.S.auto({ full: true }));
  assert.deepStrictEqual([w.p.suggestions.length, w.read()], [2, NEAR]);

  // une carte qui ne demande plus rien (la ligne est partie, ou celle qui la répétait) ne compte pas
  w = world({ 'Moi/Vie': NEAR });
  w.dup('Je nage', 'Je nage, je cours en club'); w.dup('Je cours', 'Je lis');
  assert.strictEqual(w.p.waiting().length, 2);
  w.v.write('Moi/Vie', NEAR.replace('- Je nage\n', '').replace('- Je lis\n', ''), { force: true });
  assert.strictEqual(w.p.waiting().length, 0);
}

// ---------- les dépenses ----------
const ago = (n) => { const d = new Date(Date.now() - n * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
let uid = 0;
const bill = (shop, amount, days, { text = null } = {}) => mailItem({
  uid: ++uid, messageId: `<${uid}@x>`, date: ago(days) + 'T10:00:00Z', from: { name: shop, address: `facture@${shop.toLowerCase()}.exemple` },
  subject: `Votre facture ${shop} FA-${1000 + uid}`, text: text || `Bonjour,\nTotal payé : ${amount.toFixed(2).replace('.', ',')} €`,
}, { id: 'a', label: 'g' });
const spent = (id, desc, amount, days, o = {}) => ({ id, desc, note: '', amount, category: 'Autre', date: ago(days), myShare: null, ...o });

async function money() {
  const app = await fakeApp();
  let n = 0;
  const { MesDepenses } = require(repo + '/lib/mes-depenses');
  const make = async (mails, expenses, tri = null) => {
    app.db.expenses = expenses; app.db.list = null; app.db.seen = [];
    const dir = path.join(base, 'sp' + ++n);
    const client = new MesDepenses({ dir });
    await client.connect({ url: app.url, key: WRITE });
    app.db.seen = [];
    const s = new Spending({ items: new Map(mails.map((m) => [m.id, m])) }, { dir, client });
    return { s, go: () => settle({ spending: s, tricountCards: tri }), left: async () => { const l = await s.list({ fresh: true, all: true }); return [...l.cards, ...l.likely].map((c) => c.merchant).sort(); } };
  };
  const only = () => assert.ok(app.db.seen.every((x) => x.method === 'GET'), 'rien n\'est jamais envoyé');

  // même montant, même marchand, date proche, une seule fois de chaque côté : rangée, puis annulée
  let w = await make([bill('Fnoc', 49.99, 5), bill('Zola', 12, 4)], [spent('r1', 'FNOC Lyon', 49.99, 4), spent('r2', 'Pain', 3, 4)]);
  assert.strictEqual(await w.go(), 1);
  assert.deepStrictEqual(await w.left(), ['Zola']);
  assert.deepStrictEqual(w.s.settled().map((x) => [x.merchant, x.amount]), [['Fnoc', 49.99]]);
  const [{ key }] = w.s.settled();
  assert.strictEqual(w.s.unsettle(key), true);
  assert.deepStrictEqual([await w.left(), w.s.settled().length, await w.go()], [['Fnoc', 'Zola'], 0, 0], 'remise : plus jamais rangée seule');
  assert.strictEqual((await w.s.list({ fresh: true })).likely[0].maybe[0].id, 'r1', 'et la carte dit toujours la ressemblance');
  only();

  // tout ce qui fait un doute : la carte reste
  for (const [what, mails, expenses] of [
    ['deux achats du même montant', [bill('Fnoc', 20, 5), bill('Fnoc', 20, 4)], [spent('r', 'Fnoc', 20, 4)]],
    ['deux dépenses du même montant', [bill('Fnoc', 20, 5)], [spent('r', 'Fnoc', 20, 5), spent('q', 'Fnoc', 20, 3)]],
    ['un montant à vérifier', [bill('Fnoc', 20, 5, { text: 'Bonjour, merci. 20,00 €' })], [spent('r', 'Fnoc', 20, 5)]],
    ['un autre montant', [bill('Fnoc', 20, 5)], [spent('r', 'Fnoc', 20.5, 5)]],
    ['un autre nom', [bill('Fnoc', 20, 5)], [spent('r', 'Courses', 20, 5)]],
    ['trop loin', [bill('Fnoc', 20, 9)], [spent('r', 'Fnoc', 20, 4)]],
    ['la dépense d\'un autre achat de Cortex', [bill('Fnoc', 20, 5)], [spent('r', 'Fnoc', 20, 5, { note: 'réf. cortex 12345678' })]],
    ['sa part', [bill('Fnoc', 20, 5)], [spent('r', 'Fnoc', 40, 5, { myShare: 20 })]],
  ]) {
    w = await make(mails, expenses);
    assert.strictEqual(await w.go(), 0, what);
    only();
  }
  // Tricount dit peut-être le même achat : le doute vaut aussi entre les deux
  const buy = { key: 't', amount: 20, date: ago(5), merchant: 'Fnoc', open: true };
  const marked = [];
  const tri = (list) => ({ purchases: () => list, together: (run) => run(), markSettled: (k, id) => { marked.push([k, id]); }, on: () => true });
  w = await make([bill('Fnoc', 20, 5)], [spent('r', 'Fnoc', 20, 5)], tri([buy]));
  assert.strictEqual(await w.go(), 0);
  w = await make([], [spent('r', 'Fnoc', 20, 5)], tri([buy]));
  assert.deepStrictEqual([await w.go(), marked], [1, [['t', 'r']]]);

  // injoignable, réponse illisible, liste soudain plus courte : rien n'est rangé
  w = await make([bill('Fnoc', 20, 5)], [spent('r', 'Fnoc', 20, 5)]);
  for (const list of [{ erreur: 1 }, [{ id: 'r' }]]) { app.db.list = list; assert.strictEqual(await quiet(w.go), 0); }
  app.db.list = null;
  w = await make([], Array.from({ length: 5 }, (_, i) => spent('r' + i, 'Truc', i + 1, 5)));
  await w.go();
  w.s.vault.items.set('x', bill('Fnoc', 20, 5));
  app.db.expenses = [spent('r', 'Fnoc', 20, 5)];
  assert.strictEqual(await w.go(), 0, 'cinq dépenses hier, une aujourd\'hui : pas sûr que la lecture soit entière');
  assert.strictEqual(await w.go(), 1, 'relue pareille : c\'est bien la liste');
  await new Promise((ok) => { app.server.closeAllConnections(); app.server.close(ok); });
  w.s.cache = null;
  w.s.vault.items.set('y', bill('Zola', 7, 5));
  assert.strictEqual(await quiet(w.go), 0, 'injoignable');
}

// ---------- la route, l'interrupteur, le bilan ----------
async function page() {
  const app = await fakeApp();
  const root = path.join(base, 'page');
  fs.mkdirSync(path.join(root, 'Moi'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Moi', 'Vie.md'), VIE);
  const claude = require(repo + '/lib/ai-claude');
  let asked = 0;
  claude.complete = async () => { asked++; return '[]'; };
  const seed = new Profile(new Vault(root).scan());
  const dup = (fact, keeps) => seed.suggest({ section: 'Doublon', fact, fiche: 'Vie', replaces: fact, remove: true, keeps, reason: `en double avec « ${keeps} »`, origin: 'tri' });
  dup("J'habite à Lyon", "J'habite à Lyon, dans le 3e"); dup('Mon forfait coûte 20 €', 'Mon forfait coûte 25 €');
  app.db.expenses = [spent('r1', 'Fnoc', 49.99, 4)];
  const srv = await require(repo + '/server').startServer({ vaultDir: root, port: 0, log: () => {} });
  const H = { 'X-Cortex': '1', 'Content-Type': 'application/json' };
  const call = async (p, body, more = {}) => { const r = await fetch(srv.url + p, { method: body ? 'POST' : 'GET', headers: { ...H, ...more }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, ...(await r.json()) }; };
  const note = () => fs.readFileSync(path.join(root, 'Moi', 'Vie.md'), 'utf8');
  const until = async (fn, what) => { for (const t = Date.now() + 30000; Date.now() < t;) { if (await fn()) return; await new Promise((r) => setTimeout(r, 40)); } throw new Error('attendu : ' + what); };
  try {
    await call('/api/spending/account', { url: app.url, key: WRITE });
    srv.vault.items.set('Mail/f', { ...bill('Fnoc', 49.99, 5), id: 'Mail/f' });
    // éteinte d'office ; l'assistant ne la lit ni ne la change
    assert.strictEqual((await call('/api/auto-sort')).on, false);
    for (const [p, b] of [['/api/auto-sort'], ['/api/auto-sort', { on: true }], ['/api/auto-sort/undo', { all: true }], ['/api/auto-sort/close', {}]]) assert.strictEqual((await call(p, b, { 'X-Cortex-Chat': 'c1' })).status, 403, p);
    assert.strictEqual((await call('/api/auto-sort', { on: 'oui' })).status, 400);
    assert.deepStrictEqual([note(), asked, (await call('/api/pending')).profile], [VIE, 0, 2]);

    let chromium; let devices;
    try { ({ chromium, devices } = require('./browser')); } catch { /* pas installé */ }
    let browser;
    try { browser = chromium && await chromium.launch(); } catch { /* pas de navigateur */ }
    if (!browser) {
      if (process.env.CORTEX_TEST_BROWSER === '1') throw new Error('Chromium absent');
      assert.strictEqual((await call('/api/auto-sort', { on: true })).on, true);
      await until(async () => (await call('/api/auto-sort')).done.lines.length === 1, 'trié');
      return ' (écrans sautés : pas de Chromium)';
    }
    const errors = [];
    const shot = (pg, name) => (process.env.CORTEX_SHOTS ? pg.screenshot({ path: path.join(process.env.CORTEX_SHOTS, `tri-auto-${name}.png`) }) : null);
    const open = async (o) => {
      const ctx = await browser.newContext({ reducedMotion: 'reduce', ...o });
      await env.browserTrust(ctx, srv);
      const pg = await ctx.newPage();
      pg.setDefaultTimeout(30000); // a ceiling only: 8 s was passed on a loaded PC
      pg.on('pageerror', (e) => errors.push(e.message));
      return { ctx, pg };
    };
    try {
      for (const phone of [false, true]) {
        for (const scheme of ['light', 'dark']) {
          const who = `${phone ? 'telephone' : 'pc'}-${scheme === 'light' ? 'clair' : 'sombre'}`;
          const { ctx, pg } = await open({ ...(phone ? devices['iPhone 13'] : { viewport: { width: 1366, height: 768 } }), colorScheme: scheme });
          await ctx.addInitScript((s) => { localStorage.setItem('cortexTheme', s); }, scheme);
          await pg.goto(srv.url + (phone ? '/m.html' : '/'), { waitUntil: 'load' });
          if (phone) await pg.click('[data-pend]'); else await pg.evaluate(() => goScreen('pending'));
          const box = phone ? '#pendAuto' : '#pvAuto';
          const sw = pg.locator(`${box} [data-auto-on]`);
          await sw.waitFor({ state: 'visible' });
          assert.strictEqual(await sw.isChecked(), false, who + ' : éteinte');
          assert.match(await pg.textContent(box), /Tout s'annule/);
          await shot(pg, who + '-eteinte');
          // allumée : trie tout de suite, sans rien envoyer ; le compteur suit. Sa réponse (« en cours ») arrive après la fin du
          // tri, dite par l'autre chemin : elle ne la recouvre pas
          await pg.route('**/api/auto-sort', async (r) => { const got = await r.fetch(); if (r.request().method() === 'POST') await until(async () => { const s = await call('/api/auto-sort'); return !s.running && s.done.lines.length; }, 'trié'); await new Promise((ok) => { setTimeout(ok, 150); }); await r.fulfill({ response: got }); });
          // waited for from before the click: asked after it, the answer could already be there
          await Promise.all([pg.waitForResponse((r) => r.url().endsWith('/api/auto-sort') && r.request().method() === 'POST'), sw.click()]);
          await pg.waitForTimeout(100);
          await pg.waitForFunction((b) => /1 doublon retiré, 1 dépense déjà là/.test(document.querySelector(`${b} summary`)?.textContent) && !document.querySelector(`${b} .as-busy`).textContent, box);
          await pg.unrouteAll({ behavior: 'wait' }); // une réponse encore retenue à la fermeture de la page ferait échouer l'essai
          assert.strictEqual(note(), VIE.replace("- J'habite à Lyon\n", ''));
          assert.ok(!app.db.seen.some((x) => x.method === 'POST'), 'aucune dépense envoyée');
          assert.deepStrictEqual([(await call('/api/pending')).total, (await call('/api/pending')).profile], [1, 1]);
          await pg.click(`${box} summary`);
          assert.strictEqual(await pg.locator(`${box} [data-auto-undo]`).count(), 2);
          if (phone) await pg.locator(`${box} .sort-run`).scrollIntoViewIfNeeded();
          await shot(pg, who + '-bilan');
          assert.strictEqual(await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, who + ' : rien ne déborde');
          if (phone) assert.deepStrictEqual(await pg.evaluate((b) => [...document.querySelectorAll(`${b} button, ${b} summary, ${b} label`)].filter((x) => x.getClientRects().length && x.offsetHeight < 44).map((x) => x.textContent), box), [], 'au doigt');
          // une chose annulée, puis tout
          await pg.click(`${box} li:has-text("J'habite à Lyon") [data-auto-undo]`);
          await until(() => note() === VIE, 'la ligne revenue');
          await pg.waitForFunction((b) => document.querySelectorAll(`${b} [data-auto-undo]`).length === 1, box);
          await pg.click(`${box} [data-auto-all]`);
          await until(async () => (await call('/api/auto-sort')).done.spend.length === 0, 'la dépense revenue');
          await pg.waitForSelector(`${box} .sort-run`, { state: 'detached' });
          assert.strictEqual((await call('/api/spending')).likely.length, 1);
          // Réglages : le même interrupteur
          if (phone) { await pg.click('#pendBack'); await pg.click('#more'); } else await pg.evaluate(() => openPrefs('ai'));
          const other = pg.locator((phone ? '#moreAuto' : '#prefsAutoSort') + ' [data-auto-on]');
          await other.waitFor({ state: 'visible' });
          assert.strictEqual(await other.isChecked(), true, who + ' : allumée dans Réglages');
          await shot(pg, who + '-reglages');
          await other.click();
          await until(async () => (await call('/api/auto-sort')).on === false, 'éteinte');
          await ctx.close();
          // comme au début, pour l'écran suivant : ce qui a été remis ne se range plus seul
          srv.profile.sorted.kept = []; srv.profile.saveSorted(); srv.spending.state.back = {}; srv.sorter.state.stays = [];
          srv.profile._load();
          if (!srv.profile.suggestions.some((s) => s.fact === "J'habite à Lyon")) srv.profile.suggest({ section: 'Doublon', fact: "J'habite à Lyon", fiche: 'Vie', replaces: "J'habite à Lyon", remove: true, keeps: "J'habite à Lyon, dans le 3e", reason: 'x', origin: 'tri' });
          app.db.seen = [];
        }
      }
    } finally { await browser.close(); }
    assert.deepStrictEqual(errors, []);
    return '';
  } finally { await srv.close(); srv.server.closeAllConnections?.(); app.server.close(); }
}

(async () => {
  lines();
  await profile();
  await money();
  const more = await page();
  console.log('tri tout seul: OK' + more);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
