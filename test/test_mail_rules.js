// « Range les mails de GitHub à part » (lib/mail-rules.js) par les vraies routes, contre une fausse boîte Gmail : la carte
// proposée, ce que fait le oui, ce qui reste dans la boîte de réception, les mails suivants, « Arrêter », « Tout remettre »,
// une boîte qui refuse. Jamais une vraie boîte ; expéditeurs et textes inventés. Outlook : test_mail_rules_outlook.
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const env = require('./env');
const [repo, scratch] = env.args;
const base = fs.mkdtempSync(path.join(scratch, 'mail-rules-'));
process.env.CORTEX_DATA_DIR = path.join(base, 'data');
const { mail, git, LIST, PASS, fakeGmail, account } = require('./fakes/mail-box');
const S = require(repo + '/lib/mail-senders');

const until = async (fn, what, ms = 15000) => { for (const t = Date.now() + ms; Date.now() < t;) { if (await fn()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('attendu : ' + what); };
const times = (k, fn) => Array.from({ length: k }, (_, i) => fn(i));

function pure() {
  assert.deepStrictEqual(['mail.github.com', 'github.com', 'www.impots.gouv.fr', 'gouv.fr', 'news.shop.co.uk', 'connect.sncf', 'x'].map(S.unitOf), ['github.com', 'github.com', 'impots.gouv.fr', null, 'shop.co.uk', 'connect.sncf', null]);
  assert.deepStrictEqual(['gmail.com', 'icloud.com', 'mail.com', 'mail.sncf', 'github.com'].map(S.isPersonal), [true, true, true, false, false]);
  assert.deepStrictEqual([S.nameOf('github.com', ['Camille', '[x] Un GitHub Action', 'GitHub', 'GITHUB']), S.nameOf('tcl.fr'), S.nameOf('boutique.exemple')], ['GitHub', 'TCL', 'Boutique']);
  for (const [folder, unit, same] of [['SNCF', 'sncf-connect.com', true], ['SNCF', 'connect.sncf', true], ['Trajets/SNCF', 'mail.sncf', true], ['École', 'ecole.exemple', true], ['Le', 'le.fr', false], ['Cours', 'concours.fr', false]]) assert.strictEqual(S.sameName(folder, unit), same, `${folder} / ${unit}`);
  const it = (subject, text = '') => ({ mail: { subject }, content: `Objet : x\n\n${text}` });
  for (const [subject, text] of [['Votre code de vérification', '482 913'], ['482913 est ton code de connexion'], ['Bienvenue', 'Your verification code: 482913'], ['Bonjour', 'Voici ton code à usage unique :\n\nK7QP-2M9X'], ['[GitHub] Please verify your device'],
    ['Nouvelle connexion à ton compte'], ['Réinitialise ton mot de passe'], ['A new SSH key was added to your account'], ['Alerte de sécurité'], ['Votre compte est suspendu'], ['Un point sécurité']]) assert.ok(S.isSecurity(it(subject, text)), subject);
  for (const [subject, text] of [['Tes billets pour Lyon', 'Voiture 12, place 48, le 27/12/2026'], ['-20 % avec le code NOEL2026', 'Code promo NOEL2026 valable partout'], ['[equipe/projet] Corrige la page 12']]) assert.ok(!S.isSecurity(it(subject, text)), subject);
  assert.ok(!S.isSecurity(it('[equipe/projet] Range le code de la page'), { list: true }), 'une liste parle de code, elle n\'en envoie pas');
  // un texte fait pour bloquer une recherche : lu d'un trait
  const t0 = Date.now();
  for (const c of ['1 ', '1-', 'code ', 'A-', 'nouveau ', '(', '"']) { S.isSecurity(it(c.repeat(5000), c.repeat(5000))); S.proven({ mail: { from: 'a@b.fr', fromAddress: 'a@b.fr' } }, { 'authentication-results': ['mx.google.com; ' + c.repeat(20000)] }, /^mx/); S.nameOf('a.fr', [c.repeat(9000)]); }
  assert.ok(Date.now() - t0 < 1500, `lecture linéaire : ${Date.now() - t0} ms`);
}

// ce qui peut encore donner une carte attend dans la boîte de réception : un mail récent que la lecture n'a pas vu
function toRead() {
  const { Deducer } = require(repo + '/lib/deduce');
  const dir = fs.mkdtempSync(path.join(base, 'deduce-'));
  const it = (id, h, subject) => ({ id, kind: 'mail', title: subject, mtime: Date.now() - h * 3600e3, content: `Objet : ${subject}\n\nVotre rendez-vous est confirmé.`, mail: { subject, from: 'Cabinet <a@cabinet.exemple>', fromAddress: 'a@cabinet.exemple', labels: [], att: [], addresses: [] } });
  const items = new Map([it('neuf', 1, 'Confirmation de votre rendez-vous'), it('lu', 2, 'Votre convocation au rendez-vous'), it('vieux', 60, 'Rappel : votre rendez-vous')].map((x) => [x.id, x]));
  const d = new Deducer({ items }, null, { dir, complete: async () => '' });
  d.state.seen.push('lu');
  const since = Date.now() - 864e5;
  assert.deepStrictEqual(d.toRead(since), [], 'lecture éteinte');
  d.setEnabled(true);
  assert.deepStrictEqual(d.toRead(since), ['neuf']);
  d.readsElsewhere = () => true;
  assert.deepStrictEqual(d.toRead(since), [], 'lus par un autre Cortex : ses cartes sont là-bas');
}

(async () => {
  pure();
  toRead();
  const old = { labels: [], at: 200 };
  const messages = [
    mail({ from: 'moi@gmail.com', to: 'contact@boutique.exemple', subject: 'Ma question', at: 9, id: '<q1@gmail.com>', labels: ['\\Sent'] }),
    mail({ from: 'moi@gmail.com', to: 'prof@lycee.exemple, zoe@club.exemple, reply+AB12CD34@reply.github.com', subject: 'Bonjour à tous', at: 8, labels: ['\\Sent'] }),
    ...times(24, (i) => git(i, i ? {} : { seen: false })),
    git(90, { ...old, subject: 'Un vieux mail archivé' }),
    mail({ from: 'GitHub <noreply@github.com>', subject: '[GitHub] Please verify your device', text: 'Verification code: 482913' }),
    git(91, { subject: 'Faux 1', auth: 'mx.google.com; dkim=fail header.i=@github.com; dmarc=fail header.from=github.com' }),
    git(92, { subject: 'Faux 2', auth: [`mx.google.com; spf=pass smtp.mailfrom="x;dmarc=pass header.from=github.com"@pirate.exemple; dkim=pass header.i=@pirate.exemple; dmarc=fail header.from=github.com`, PASS('github.com')] }),
    git(93, { subject: 'Faux 3', auth: PASS('github.com').replace('mx.google.com', 'mx.pirate.exemple') }),
    git(94, { subject: 'Rendez-vous de projet jeudi' }),
    git(95, { subject: 'Déjà rangé ailleurs', labels: ['Important à moi'] }),
    // l'expéditeur que le filtre de l'utilisateur range déjà, et ses deux autres domaines
    ...times(6, (i) => mail({ from: 'SNCF <info@connect.sncf>', subject: `Billet ${i}`, at: 1 + i, labels: ['SNCF'] })),
    ...times(4, (i) => mail({ from: 'SNCF Connect <a@sncf-connect.com>', subject: `Voyage ${i}`, at: 1 + i })),
    ...times(2, (i) => mail({ from: 'SNCF <b@mail.sncf>', subject: `Offre ${i}`, at: 1 + i })),
    // jamais proposés : quelqu'un à qui il écrit, une messagerie, son école, un service qui écrit pour tous
    ...times(30, (i) => mail({ from: 'Zoé <zoe@club.exemple>', subject: `Match ${i}`, at: i % 28 })),
    ...times(31, (i) => mail({ from: `Ami <ami${i}@gmail.com>`, subject: `Salut ${i}`, at: i % 28 })),
    ...times(32, (i) => mail({ from: 'Vie scolaire <vie@ecole.exemple>', subject: `Absence ${i}`, at: i % 28 })),
    ...times(33, (i) => mail({ from: 'Lettre <lettre@substack.com>', subject: `Lettre ${i}`, at: i % 28 })),
    // des questions posées à une boutique : la réponse d'une personne reste, la publicité part
    mail({ from: 'Léa de la Boutique <lea@boutique.exemple>', subject: 'Re: Ma question', more: ['In-Reply-To: <q1@gmail.com>', 'References: <q1@gmail.com>'] }),
    mail({ from: 'Boutique <robot@boutique.exemple>', subject: 'Réponse automatique', more: ['In-Reply-To: <q1@gmail.com>', 'Auto-Submitted: auto-replied'] }),
    mail({ from: 'Boutique <promo@boutique.exemple>', subject: 'Soldes', more: LIST }),
  ];
  const box = await fakeGmail(messages, { SNCF: [2, 4], 'Important à moi': [0, 1], Archives: [0, 3], Vide: [0, 0] });
  const vaultDir = path.join(base, 'vault');
  fs.mkdirSync(vaultDir);
  const { dataDir } = require(repo + '/lib/items');
  const dir = dataDir(vaultDir);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify([account(box.port), { id: 'e1', type: 'outlookpc', label: 'École', user: 'moi@ecole.exemple' }]));
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  const call = async (method, p, body) => { const r = await fetch(srv.url + p, { method, headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  const get = (p) => call('GET', p);
  const post = (p, b) => call('POST', p, b);
  const idOf = (subject) => [...srv.vault.items.values()].find((x) => x.kind === 'mail' && x.mail.subject === subject)?.id;
  const cached = (subject) => srv.vault.items.get(idOf(subject)).mail;
  const listed = async (q) => { const out = []; for (let next = ''; next !== null;) { const r = await get(`/api/mails?box=g1&limit=100${q}&before=${encodeURIComponent(next)}`); out.push(...r.items.map((x) => x.subject)); next = r.next; } return out.sort(); };
  const calm = () => until(() => !srv.accounts.running.size, 'la boîte libre');
  const rule = async (id) => (await get('/api/mail/rules')).rules.find((r) => r.id === id);
  const store = path.join(dir, 'mail', 'g1.rules.json');
  try {
    await srv.accounts.sync('g1');
    assert.strictEqual(srv.accounts.list()[0].error, null);
    const start = box.inbox();

    // ---------- une carte, une seule ----------
    let { card, rules } = await get('/api/mail/rules');
    assert.deepStrictEqual(rules, []);
    assert.deepStrictEqual([card.who, card.folder, card.exists, card.domains, card.box, card.here], ['GitHub', 'GitHub', false, ['github.com'], 'g1', 31]);
    assert.strictEqual(card.examples.length, 3);
    assert.ok(card.count >= 24 && card.count <= 31, String(card.count));

    // les dossiers de l'utilisateur, avec leurs non lus ; un dossier vide n'encombre pas
    const boxes = (await get('/api/mails')).boxes;
    assert.deepStrictEqual(boxes.find((b) => b.id === 'g1').folders, [{ name: 'Archives', total: 3, unseen: 0 }, { name: 'Important à moi', total: 1, unseen: 0 }, { name: 'SNCF', total: 6, unseen: 2 }]);
    assert.deepStrictEqual(await listed('&folder=SNCF'), times(6, (i) => `Billet ${i}`));
    assert.strictEqual((await get('/api/mails?folder=SNCF')).status, 400);

    // « Ignorer » : plus jamais cet expéditeur, et rien d'autre avant demain
    assert.strictEqual((await post('/api/mail/rules/ignore', { box: 'g1', domains: ['github.com'] })).ok, true);
    assert.strictEqual((await get('/api/mail/rules')).card, null);
    const tomorrow = () => { const s = JSON.parse(fs.readFileSync(store, 'utf8')); fs.writeFileSync(store, JSON.stringify({ ...s, askedAt: s.askedAt - 25 * 3600e3 })); };
    tomorrow();
    // les deux autres domaines de SNCF, réunis dans le dossier qui existe déjà ; ni l'ami, ni l'école, ni le club
    ({ card } = await get('/api/mail/rules'));
    assert.deepStrictEqual([card.who, card.folder, card.exists, card.domains, card.here], ['SNCF', 'SNCF', true, ['sncf-connect.com', 'mail.sncf'], 6]);

    // ---------- depuis un mail ouvert : proposé même après « Ignorer », refusé là où ça n'a pas de sens ----------
    const offer = await get('/api/mail/rules/for?id=' + encodeURIComponent(idOf('[equipe/projet] Corrige la page 3 (GitHub #3)')));
    assert.deepStrictEqual([offer.status, offer.who, offer.domains, offer.here], [200, 'GitHub', ['github.com'], 31]);
    for (const [subject, why] of [['Match 1', /Tu écris à cette adresse/], ['Salut 1', /messagerie/], ['Absence 1', /une de tes boîtes/], ['Lettre 1', /beaucoup d'entreprises/], ['Ma question', /tu as écrit/]]) {
      const r = await get('/api/mail/rules/for?id=' + encodeURIComponent(idOf(subject)));
      assert.strictEqual(r.status, 409, subject);
      assert.match(r.error, why);
    }
    assert.strictEqual((await get('/api/mail/rules/for?id=x')).status, 404);
    for (const [b, status] of [[{ box: 'g1', domains: ['github.com'], folder: '  ' }, 400], [{ box: 'g1', domains: ['github.com'], folder: 'Corbeille' }, 400], [{ box: 'g1', domains: ['github.com'], folder: 'a/b' }, 400],
      [{ box: 'g1', domains: ['gmail.com'], folder: 'Amis' }, 400], [{ box: 'g1', domains: ['mail.github.com'], folder: 'X' }, 400], [{ box: 'g1', domains: ['inconnu.exemple'], folder: 'X' }, 404], [{ box: 'e1', domains: ['github.com'], folder: 'X' }, 409], [{ box: 'g1', domains: [], folder: 'X' }, 400]]) assert.strictEqual((await post('/api/mail/rules', b)).status, status, JSON.stringify(b));
    assert.deepStrictEqual(box.inbox(), start, 'rien n\'a bougé avant le oui');

    // ---------- le oui ----------
    srv.mailActions.propose({ type: 'event', title: 'Point projet', start: new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 16), end: null }, { mailId: idOf('Rendez-vous de projet jeudi') });
    assert.strictEqual(srv.mailActions.list().length, 1);
    const [made, again] = await Promise.all([post('/api/mail/rules', { box: 'g1', domains: ['github.com'], folder: 'GitHub' }), post('/api/mail/rules', { box: 'g1', domains: ['github.com'], folder: 'GitHub' })]);
    assert.strictEqual(made.status, 200, made.error);
    assert.strictEqual(again.rule.id, made.rule.id, 'un double clic : une seule règle');
    const id = made.rule.id;
    await until(async () => (await rule(id)).done, 'la règle appliquée');
    await calm();
    const kept = ['Faux 1', 'Faux 2', 'Faux 3', 'Rendez-vous de projet jeudi', '[GitHub] Please verify your device'];
    assert.deepStrictEqual(box.inbox().filter((s) => /GitHub|Faux|projet/.test(s)), [...kept].sort(), 'reste : code, faux expéditeurs, mail d\'une carte');
    assert.deepStrictEqual(start.filter((s) => !/GitHub|Faux|projet/.test(s)), box.inbox().filter((s) => !/GitHub|Faux|projet/.test(s)), 'les autres expéditeurs : rien');
    const one = '[equipe/projet] Corrige la page 0 (GitHub #0)';
    assert.deepStrictEqual(box.labels(one), ['GitHub']);
    assert.deepStrictEqual(box.flags(one), [], 'pas marqué comme lu');
    assert.deepStrictEqual(box.labels('Un vieux mail archivé'), ['GitHub'], 'les archivés aussi, comme un filtre Gmail');
    assert.deepStrictEqual(box.labels('Déjà rangé ailleurs'), ['GitHub', 'Important à moi']);
    assert.strictEqual(box.all().length, messages.length, 'rien n\'est supprimé');
    assert.strictEqual(box.made().filter((x) => x === 'GitHub').length, 1);
    let now = await rule(id);
    assert.deepStrictEqual([now.moved, now.left, now.state, now.error], [26, { auth: 3, code: 1, wait: 1 }, 'on', null]);
    // Cortex suit, sans relire la boîte ; la recherche et le reste lisent toujours ces mails
    assert.deepStrictEqual(cached(one).labels, ['GitHub']);
    assert.ok(!(await listed('')).includes(one));
    assert.strictEqual((await listed('&folder=GitHub')).length, 26);
    const found = await (await fetch(srv.url + '/api/search?q=' + encodeURIComponent('"Corrige la page 7"') + '&type=mail')).json();
    assert.ok((found.results || found).some((x) => /page 7/.test(x.title)), 'toujours trouvé');
    assert.ok(!fs.readdirSync(vaultDir, { recursive: true }).some((f) => /rules|folders\.json/.test(String(f))), 'rien dans le dossier de notes');

    // ---------- les suivants, une fois chacun ----------
    box.add(git(200, { subject: 'Un nouveau', at: 0.01 }));
    box.find(one)['X-GM-LABELS'].push('\\Inbox'); // l'utilisateur le remet lui-même
    srv.mailActions.dismiss(srv.mailActions.list()[0].id);
    await srv.accounts.sync('g1');
    assert.deepStrictEqual(box.labels('Un nouveau'), ['GitHub']);
    assert.deepStrictEqual(box.labels('Rendez-vous de projet jeudi'), ['GitHub'], 'sa carte a reçu une réponse');
    assert.deepStrictEqual(box.labels(one), ['GitHub', '\\Inbox'].sort(), 'jamais rangé deux fois');
    assert.strictEqual((await rule(id)).left.wait, undefined);

    // ---------- « Arrêter », puis « Reprendre » ----------
    assert.strictEqual((await post('/api/mail/rules/change', { id, op: 'stop' })).rule.state, 'off');
    box.add(git(201, { subject: 'Pendant l\'arrêt', at: 0.01 }));
    await srv.accounts.sync('g1');
    assert.deepStrictEqual(box.labels('Pendant l\'arrêt'), ['\\Inbox']);
    await post('/api/mail/rules/change', { id, op: 'start' });
    await until(() => box.labels('Pendant l\'arrêt').includes('GitHub'), 'repris');
    await calm();

    // ---------- une boîte qui refuse le dit, et n'insiste pas ----------
    const { ImapFlow } = require('imapflow');
    const real = ImapFlow.prototype.messageFlagsAdd;
    let tries = 0;
    ImapFlow.prototype.messageFlagsAdd = async function no() { tries++; return false; };
    box.add(git(202, { subject: 'Refusé', at: 0.01 }));
    await srv.accounts.sync('g1');
    await srv.accounts.sync('g1');
    assert.strictEqual(tries, 1);
    now = await rule(id);
    assert.deepStrictEqual([now.stuck, box.labels('Refusé'), srv.accounts.list()[0].error], [true, ['\\Inbox'], null]);
    assert.match(now.error, /refuse de ranger dans « GitHub »/);
    ImapFlow.prototype.messageFlagsAdd = real;
    // coupé entre les deux gestes : repris, et « Tout remettre » sait toujours ce qui a été fait
    const out = ImapFlow.prototype.messageFlagsRemove;
    ImapFlow.prototype.messageFlagsRemove = async function cut() { throw Object.assign(new Error('Connection closed'), { code: 'ECONNRESET' }); };
    await post('/api/mail/rules/change', { id, op: 'start' });
    await until(() => box.labels('Refusé').includes('GitHub'), 'étiquette posée');
    await calm();
    assert.deepStrictEqual([box.labels('Refusé'), (await rule(id)).stuck], [['GitHub', '\\Inbox'].sort(), false], 'une coupure se réessaie');
    ImapFlow.prototype.messageFlagsRemove = out;
    await srv.accounts.sync('g1');
    assert.deepStrictEqual([box.labels('Refusé'), (await rule(id)).error], [['GitHub'], null]);

    // le dossier supprimé dans Gmail : dit, jamais refait seul
    box.server.folderCache.GitHub && delete box.server.folderCache.GitHub;
    delete box.server.storage[''].folders.GitHub;
    box.add(git(203, { subject: 'Sans dossier', at: 0.01 }));
    await srv.accounts.sync('g1');
    assert.match((await rule(id)).error, /n'existe plus/);
    assert.deepStrictEqual(box.labels('Sans dossier'), ['\\Inbox']);
    await post('/api/mail/rules/change', { id, op: 'start' });
    await until(() => box.labels('Sans dossier').includes('GitHub'), 'dossier refait à sa demande');
    await calm();

    // ---------- « Tout remettre » : l'état exact d'avant ----------
    box.find(one)['X-GM-LABELS'] = ['GitHub'];
    await post('/api/mail/rules/change', { id, op: 'undo' });
    await until(async () => !(await rule(id)), 'la règle partie');
    await calm();
    const came = ['Un nouveau', 'Pendant l\'arrêt', 'Refusé', 'Sans dossier'];
    assert.deepStrictEqual(box.inbox(), [...start, ...came].sort());
    assert.deepStrictEqual(box.labels('Un vieux mail archivé'), [], 'un archivé reste archivé');
    assert.deepStrictEqual(box.labels('Refusé'), ['\\Inbox'], 'rangé en deux fois : les deux gestes sont défaits');
    assert.deepStrictEqual(box.labels('Déjà rangé ailleurs'), ['Important à moi']);
    assert.ok(cached(one).labels.includes('Boîte de réception') && !cached(one).archived);
    assert.deepStrictEqual(box.flags(one), []);
    tomorrow();
    assert.notStrictEqual((await get('/api/mail/rules')).card?.who, 'GitHub', 'pas proposé de nouveau');

    // ---------- la réponse d'une personne reste ----------
    const shop = await post('/api/mail/rules', { box: 'g1', domains: ['boutique.exemple'], folder: 'Boutique été' });
    await until(async () => (await rule(shop.rule.id)).done, 'la boutique rangée');
    await calm();
    assert.deepStrictEqual(box.inbox().filter((s) => /question|automatique|Soldes/.test(s)), ['Re: Ma question']);
    assert.deepStrictEqual(box.labels('Soldes'), ['Boutique été']);
    assert.deepStrictEqual((await rule(shop.rule.id)).left, { reply: 1 });
    // défaite avant même d'avoir servi : rien ne part
    const quick = await post('/api/mail/rules', { box: 'g1', domains: ['sncf-connect.com', 'mail.sncf'], folder: 'sncf' });
    assert.strictEqual(quick.rule.folder, 'SNCF', 'le dossier qui existe, sous son nom');
    await post('/api/mail/rules/change', { id: quick.rule.id, op: 'undo' });
    await until(async () => !(await rule(quick.rule.id)), 'défaite');
    await calm();
    assert.deepStrictEqual(box.labels('Voyage 1'), ['\\Inbox']);

    // ---------- ce que l'utilisateur range dans Gmail se voit ici ----------
    box.find('Voyage 2')['X-GM-LABELS'] = ['SNCF'];
    const file = path.join(dir, 'mail', 'g1.folders.json');
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), truthAt: 0 }));
    await srv.accounts.sync('g1');
    assert.ok((await listed('&folder=SNCF')).includes('Voyage 2') && !(await listed('')).includes('Voyage 2'));

    // le compte retiré emporte ses règles
    await srv.accounts.remove('g1');
    assert.ok(!fs.existsSync(store) && !fs.existsSync(file));
    console.log('règles des mails : OK');
  } finally {
    await srv.close();
    await box.close();
  }
})().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
