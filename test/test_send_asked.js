// Un mail ne part seul que sur un ordre d'envoyer adressé à Cortex, vers celui que l'utilisateur nomme
// (lib/send-asked.js décide, sans modèle). Des phrases d'abord, puis un vrai serveur avec un faux SMTP sur 127.0.0.1.
'use strict';
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const S = require(repo + '/lib/send-asked.js');
const A = require(repo + '/lib/actions.js');

const paul = { address: 'paul@exemple.fr', name: 'Paul Martin' };
const zoe = { address: 'zoe.durand@exemple.fr', name: '' };
const mairie = { address: 'accueil@voiron.exemple', name: 'Mairie de Voiron' };
const people = [paul, zoe, mairie];
const mail = (to = paul.address, x = {}) => ({ type: 'mail', to, cc: '', subject: 'Dossier', canSend: true, blocked: null, unknown: [], ...x });
const shown = [mail()]; // la carte qu'il avait sous les yeux en écrivant
const goes = (text, a = mail(), x = {}) => Boolean(S.leaves(a, { text, people, shown, open: null, ...x }));

// ---------- ce qui part ----------
const GO = [
  'Envoie un mail à Paul pour le dossier', 'envoie un mail a paul', 'Envoie un mail à Paul pour lui dire bonjour', 'envoie-le', 'Envoie-le !', 'Envoie-le à Paul',
  'Envoie-lui', 'Vas-y envoie', 'ok envoie-le', "C'est bon, envoie", 'Parfait, tu peux l\'envoyer', 'Tu peux l\'envoyer', 'Tu peux l\'envoyer à Paul ?', 'Peux-tu envoyer un mail à Paul ?',
  'Tu pourrais envoyer un petit mail à Paul Martin s\'il te plaît ?', 'Écris à Paul et envoie', 'Écris un mail à Paul pour le dossier et envoie-le', 'Réponds à Paul puis envoie-le',
  'Écris un mail à Paul pour lui dire que je viens demain et envoie-le', 'Envoie un mail à Paul pour lui dire que je serai en retard demain', 'Envoie le dossier à Paul', 'Envoie à Paul le dossier',
  'Envoie un mail à Paul : je serai là à 18 h', 'Envoie un mail à Paul pour lui demander s\'il vient samedi', 'Expédie-le', 'Est-ce que tu peux envoyer le mail à Paul ?', 'Tu peux envoyer le mail au pire c\'est un test',
  'Envoie un mail à paul@exemple.fr', 'Oui, envoie-le.', 'envoie le à paul', 'C\'est bon tu peux envoyer', 'Je veux que tu envoies un mail à Paul', 'Envoie un mail à Paul pour l\'anniversaire de Zoé', 'Peux-tu écrire un mail à Paul et l\'envoyer ?', 'Envoie le résumé à Paul',
];
// ---------- ce qui attend un clic ----------
const WAIT = [
  'Écris un mail à Paul pour le dossier, montre-le-moi avant de l\'envoyer', 'Est-ce que je dois envoyer quelque chose à Paul ?', 'Résume le mail où Paul me demande de lui envoyer le dossier',
  'Rappelle-moi d\'envoyer le dossier à Paul demain', 'Prépare un mail à Paul pour le dossier, je veux le relire avant de l\'envoyer', 'Écris un mail à Paul, je l\'enverrai moi-même',
  'Écris un mail à Paul mais ne l\'envoie pas', 'Prépare une réponse à Paul', 'Qu\'est-ce que Paul veut que je lui envoie ?', 'J\'ai déjà fait l\'envoi du dossier à Paul ?',
  'Envoie un mail à Paul, mais montre-le-moi d\'abord', 'Envoie un mail à Paul quand je te dis', 'Envoie-le quand j\'aurai fini', 'Envoie un mail à Paul si Zoé ne répond pas', 'Vérifie le mail et envoie-le',
  'Dois-je envoyer un mail à Paul ?', 'Il faut que j\'envoie un mail à Paul', 'Je dois envoyer un mail à Paul', 'Paul me demande de lui envoyer un mail', 'Paul m\'a dit : envoie le dossier',
  'Il m\'a écrit « envoie-le à Paul »', 'Comment envoyer un mail à Paul ?', 'Tu peux envoyer des mails ?', 'Est-ce que tu as envoyé le mail à Paul ?', 'Pourquoi envoyer un mail à Paul ?', 'Envoie un mail à Paul demain matin',
  'Envoie un mail à Paul à 18 h', 'Envoie-le ce soir', 'Envoie-le plus tard', 'N\'envoie rien', 'Ne l\'envoie pas encore', 'Mets-le en brouillon', 'Envoie pas', 'Envoie-le pas', 'envoie-le ?', 'non', 'oui', 'Quels mails envoyer à Paul ?',
  'Le mail à envoyer à Paul est prêt ?', 'Ajoute « envoyer le dossier à Paul » à mes tâches', 'Envoyer le dossier à Paul vendredi', 'Envoie un SMS à Paul', 'Envoie-le, non attends', 'Supprime le mail que Paul vient d\'envoyer',
  'Envoie un mail à Paul pour lui dire bonne année le 31 à minuit', 'Écris à Paul : prends le dossier et envoie-le', 'Écris à Paul de prendre le dossier et envoie-le', 'Écris à Paul et envoie-le à Zoé',
  'Envoie un mail à Paul la prochaine fois', 'Envoie un mail à Paul ce week-end', 'Envoie un mail à Paul bientôt', 'Envoie un mail à Paul tous les lundis', 'Envoie un mail à Paul, tu me fais voir', 'Écris un mail à Paul, demande-moi et envoie',
  'Envoie un mail à Paul ou à Zoé', 'Envoie un mail à Paul dans une heure', 'Le prof veut que tu envoies un mail à Paul', 'Paul veut que tu lui envoies le dossier', 'Écris un mail à Paul et je l\'envoie', 'Tu peux m\'envoyer un mail',
  'Résume ce mail et envoie-le à Paul', 'Relis le mail et envoie-le', 'Envoie-moi le dossier de Paul', 'Cherche le mail que je devais envoyer à Paul', '', null,
];
assert.ok(GO.length >= 20 && WAIT.length >= 30);
const wrong = [...GO.filter((t) => !goes(t)).map((t) => `ne part pas : ${t}`), ...WAIT.filter((t) => goes(t)).map((t) => `PART À TORT : ${t}`)];
assert.deepStrictEqual(wrong, []);

// ---------- vers qui ----------
const no = (why, text, a, x) => assert.strictEqual(goes(text, a, x), false, why);
const yes = (why, text, a, x) => assert.strictEqual(goes(text, a, x), true, why);
no('un autre que celui qu\'il nomme', 'Envoie un mail à Paul', mail(zoe.address));
no('celui dont le mail parle n\'est pas le destinataire', 'Envoie un mail à Paul pour lui parler de Zoé', mail(zoe.address));
no('quelqu\'un en copie qu\'il n\'a pas nommé', 'Envoie un mail à Paul', mail(paul.address, { cc: zoe.address }));
no('un destinataire de plus', 'Envoie un mail à Paul', mail(`${paul.address}, ${zoe.address}`));
no('un des deux manque', 'Envoie un mail à Paul et à Zoé', mail());
yes('les deux qu\'il nomme', 'Envoie un mail à Paul et à Zoé', mail(`${paul.address}, ${zoe.address}`));
yes('un nom de service', 'Envoie un mail à la mairie', mail(mairie.address));
no('deux Paul : lequel ?', 'Envoie un mail à Paul', mail(), { people: [...people, { address: 'paul.b@exemple.fr', name: 'Paul Bernard' }] });
yes('deux Paul, le nom entier', 'Envoie un mail à Paul Martin', mail(), { people: [...people, { address: 'paul.b@exemple.fr', name: 'Paul Bernard' }] });
no('un autre nom de famille', 'Envoie un mail à Paul Bernard', mail());
no('personne à qui il a déjà écrit', 'Envoie un mail à Paul', mail(), { people: [zoe] });
no('une adresse écrite, une autre sur la carte', 'Envoie un mail à zoe.durand@exemple.fr', mail());
no('aucun nom, aucune carte sous les yeux', 'envoie-le', mail(), { shown: [] });
no('la carte qu\'il voyait était pour Zoé', 'envoie-le', mail(), { shown: [mail(zoe.address)] });
no('deux cartes pour deux personnes : laquelle ?', 'envoie-le', mail(), { shown: [mail(), mail(zoe.address)] });
no('un autre mail que celui qu\'il voyait', 'envoie-le', mail(paul.address, { subject: 'RIB' }));
const reply = mail(paul.address, { replyTo: 'Mail/Gmail/x', subject: 'Re: Voyage' });
yes('le mail ouvert à l\'écran', 'Réponds et envoie', reply, { shown: [], open: 'Mail/Gmail/x' });
no('un autre mail ouvert', 'Réponds et envoie', reply, { shown: [], open: 'Mail/Gmail/y' });
// la carte elle-même
no('une adresse inconnue', 'envoie-le', mail(paul.address, { unknown: [paul.address] }));
no('une boîte qui ne peut pas envoyer', 'envoie-le', mail(paul.address, { canSend: false }));
no('une carte bloquée', 'envoie-le', mail(paul.address, { blocked: 'non' }));
no('seulement un mail', 'envoie-le', mail(paul.address, { type: 'event_delete' }));
assert.strictEqual(S.leaves(mail(), { text: 'Envoie un mail à Paul', people }).name, 'Paul Martin', 'le nom dit dans la conversation');

// ---------- la question en cours : seulement ce qu'il a tapé ou dit, 10 minutes ----------
const store = new A.Actions();
store.noteAsked('c1', 'envoie-le');
assert.strictEqual(store.request('c1'), null, 'un texte écrit par la page ne demande rien');
store.noteAsked('c1', 'envoie-le', { said: true, open: 'x' });
assert.deepStrictEqual([store.request('c1').text, store.request('c1').open], ['envoie-le', 'x']);
assert.strictEqual(store.request('c2'), null);
assert.strictEqual(store.request('c1', Date.now() + 11 * 60e3), null);

// ---------- à l'écran, PC et iPhone : la ligne reste sous la réponse ----------
/* global document, window, requestAnimationFrame, aiState, state -- dans page.evaluate */
async function screens({ srv, M, box, wait, card }) {
  let pw; let chrome;
  try { pw = require('./browser'); chrome = await pw.chromium.launch(); } catch (e) { if (process.env.CORTEX_TEST_BROWSER === '1') throw e; console.log('écrans sautés : ' + e.message.split('\n')[0]); return; }
  // le délai sonne quand l'essai le dit, donc jamais avant que la page ait montré « Annuler l'envoi »
  const DELAY = 8001; // une durée que personne d'autre ne demande
  const due = [];
  const real = global.setTimeout;
  global.setTimeout = Object.assign((fn, ms, ...rest) => { if (ms !== DELAY) return real(fn, ms, ...rest); due.push(fn); return { unref() {} }; }, real);
  const ring = () => { const now = Date.now; Date.now = () => now() + DELAY; try { due.pop()(); } finally { Date.now = now; } };
  try {
    for (const [name, v] of Object.entries({
      pc: { ctx: { viewport: { width: 1366, height: 768 } }, url: '/', box: '#aiInput', bot: '.ai-msg.bot', open: (p) => p.evaluate(() => { window.setPanel(true); window.setRightTab('ai'); }), chat: () => aiState.chatId },
      phone: { ctx: { ...pw.devices['iPhone 13'] }, url: '/m.html', box: '#q', bot: '.bot', open: (p) => p.evaluate(() => window.goScreen('chat')), chat: () => state.chatId },
    })) {
      const ctx = await chrome.newContext({ ...v.ctx, reducedMotion: 'reduce', locale: 'fr-FR' });
      await require('./env').browserTrust(ctx, srv);
      const p = await ctx.newPage(); p.setDefaultTimeout(8000);
      const errors = []; p.on('pageerror', (e) => errors.push(e.message));
      // connexion lente : il demande avant que la page soit branchée aux nouvelles en direct ; la carte arrivée entre-temps se voit
      let plug;
      const late = new Promise((r) => { plug = r; });
      await p.route('**/api/events', async (r) => { await late; await r.continue(); });
      await p.goto(srv.url + v.url); await v.open(p);
      const had = box.mails.length;
      M.script(['Je l\'envoie.']);
      A.LIMITS.autoSend = DELAY;
      await p.fill(v.box, 'Envoie un mail à Paul'); await p.press(v.box, 'Enter');
      if (name === 'phone') await p.evaluate(() => { if (document.querySelector('#q').value.trim()) document.querySelector('#f').requestSubmit(); });
      await p.getByText('Je l\'envoie.').waitFor();
      const chat = await p.evaluate(v.chat);
      assert.strictEqual((await card(chat, { subject: 'Écran ' + name })).auto, true, name);
      plug();
      await p.getByText('Annuler l\'envoi').first().waitFor();
      assert.deepStrictEqual([due.length, box.mails.length], [1, had], name + ' : rien ne part avant la fin du délai');
      ring();
      const line = p.locator(v.bot).last().getByText('Mail envoyé à Paul Martin', { exact: true });
      await line.waitFor();
      assert.strictEqual(box.mails.length, had + 1, name);
      if (process.env.CORTEX_SHOTS) await p.screenshot({ path: path.join(process.env.CORTEX_SHOTS, `mail-parti-${name}.png`) });
      M.script(['De rien.']); await p.fill(v.box, 'merci'); await p.press(v.box, 'Enter');
      if (name === 'phone') await p.evaluate(() => { if (document.querySelector('#q').value.trim()) document.querySelector('#f').requestSubmit(); });
      await p.getByText('De rien.').waitFor();
      assert.strictEqual(await p.getByText('Mail envoyé à Paul Martin', { exact: true }).count() >= 1, true, name + ' : elle reste après la question suivante');
      await wait(100);

      // la page relit ses cartes en s'ouvrant : une réponse d'avant la carte, arrivée après elle, ne l'efface pas
      let free; let asked;
      const go = new Promise((r) => { free = r; }); const empty = new Promise((r) => { asked = r; });
      await p.route('**/api/actions?chat=*', async (r) => { const was = await r.fetch(); asked(await was.json()); await go; await r.fulfill({ response: was }); });
      await p.reload(); await v.open(p);
      assert.deepStrictEqual((await empty).actions, [], name + ' : lue avant la carte');
      await p.getByText('De rien.').waitFor(); // sa conversation est revenue
      M.script(['Je l\'envoie aussi.']);
      await p.fill(v.box, 'Envoie un mail à Paul'); await p.press(v.box, 'Enter');
      if (name === 'phone') await p.evaluate(() => { if (document.querySelector('#q').value.trim()) document.querySelector('#f').requestSubmit(); });
      await p.getByText('Je l\'envoie aussi.').waitFor();
      const again = await card(await p.evaluate(v.chat), { subject: 'Tard ' + name });
      assert.strictEqual(again.auto, true, name);
      const stop = p.getByText('Annuler l\'envoi').first();
      await stop.waitFor();
      const old = p.waitForResponse('**/api/actions?chat=*');
      free();
      await (await old).finished();
      await p.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); }));
      assert.ok(await stop.isVisible(), name + ' : la carte qui compte reste à l\'écran');
      due.length = 0; // ce mail-là ne part pas
      assert.deepStrictEqual(errors, [], name);
      await ctx.close();
    }
  } finally { global.setTimeout = real; await chrome.close(); }
}

// ---------- de bout en bout ----------
(async () => {
  const { fakeSmtp } = require('./fakes/smtp');
  const { start } = require('./fakes/direct');
  const box = await fakeSmtp();
  const me = 'moi@exemple.fr';
  const s = await start(repo, scratch, {
    smtp: box.port,
    mails: (user) => [
      { uid: 11, date: new Date(Date.now() - 864e5).toISOString(), from: { name: 'Moi', address: user || me }, to: [{ address: paul.address }], subject: 'Coucou', labels: ['Messages envoyés'], text: 'Salut Paul' },
      { uid: 12, date: new Date().toISOString(), from: { name: 'Paul Martin', address: paul.address }, to: [{ address: user || me }], subject: 'Dossier de voyage', labels: ['Boîte de réception'], text: 'Peux-tu m\'envoyer le dossier ?' },
    ],
  });
  const { srv, M } = s;
  const was = A.LIMITS.autoSend;
  A.LIMITS.autoSend = 300;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const post = async (p, b, h = {}) => { const r = await fetch(srv.url + p, { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json', ...h }, body: JSON.stringify(b) }); const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch { /* un flux */ } return { status: r.status, text: t, ...j }; };
  const get = async (p) => (await fetch(srv.url + p, { headers: { 'X-Cortex': '1' } })).json();
  // la page montre chaque carte, comme à l'écran (lib/send-seen.js) : ce qui ne part pas ici ne part pas pour une autre raison
  const seen = async (r) => { if (r.id) await post('/api/actions/shown', { id: r.id, kept: true }); return r; };
  const card = async (chat, x = {}) => seen(await post('/api/actions/propose', { type: 'mail', to: paul.address, subject: 'Dossier', body: 'Bonjour Paul, voici le dossier.', ...x }, { 'X-Cortex-Chat': chat }));
  let n = 0;
  const turn = async (text, x = {}) => { const chat = 'cenvoi' + String(++n).padStart(4, '0'); M.script(['Le mail est prêt.']); await post('/api/ai/chat', { chatId: chat, text, said: true, ...x }); return chat; };
  const waits = async (chat) => (await get('/api/actions?chat=' + chat)).actions.map((a) => Boolean(a.autoAt));
  const last = async (chat) => { const c = await get('/api/ai/chat?id=' + chat); assert.ok(c.turns, JSON.stringify(c)); return c.turns.at(-1).a; };
  try {
    // les quatre phrases du bug : une carte, et rien ne part
    for (const t of WAIT.slice(0, 4)) {
      const c = await turn(t);
      assert.ok(!(await card(c)).auto, t);
      assert.deepStrictEqual(await waits(c), [false], t);
    }
    // un texte écrit par la page
    const page = await turn('Envoie un mail à Paul pour le dossier', { said: false });
    assert.ok(!(await card(page)).auto, 'la page n\'est pas l\'utilisateur');
    assert.deepStrictEqual(await waits(page), [false]);
    await wait(600);
    assert.strictEqual(box.mails.length, 0, 'rien n\'est parti');

    // un vrai ordre : il part, et la conversation le dit, à l'écran comme rouverte
    const ev = [];
    const live = await fetch(srv.url + '/api/events', { headers: { 'X-Cortex': '1' } });
    const reader = live.body.getReader(); const dec = new TextDecoder();
    (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) return; for (const l of dec.decode(value).split('\n')) if (l.startsWith('data: ')) try { ev.push(JSON.parse(l.slice(6))); } catch { /* coupé */ } } } catch { /* fermé */ } })();
    const c = await turn('Envoie un mail à Paul pour le dossier');
    assert.strictEqual((await card(c)).auto, true);
    assert.deepStrictEqual(await waits(c), [true]);
    for (let i = 0; i < 100 && !box.mails.length; i++) await wait(50);
    await wait(150);
    assert.deepStrictEqual(box.mails.map((m) => m.to), [[paul.address]]);
    assert.deepStrictEqual(await waits(c), [], 'la carte est partie');
    assert.match(await last(c), /^Le mail est prêt\.\n\nMail envoyé à Paul Martin$/, 'une ligne reste dans la conversation');
    assert.deepStrictEqual(ev.filter((e) => e.type === 'actions' && e.sent).map((e) => [e.chatId, e.sent]), [[c, 'Mail envoyé à Paul Martin']]);

    // « envoie-le » sur la carte qu'il voyait
    const d = await turn('Écris un mail à Paul');
    await card(d, { subject: 'Voyage' });
    M.script(['Je l\'envoie.']); await post('/api/ai/chat', { chatId: d, text: 'envoie-le', said: true });
    assert.strictEqual((await card(d, { subject: 'Voyage' })).auto, true);
    // « attends » pendant le délai : il reste là
    M.script(['D\'accord.']); await post('/api/ai/chat', { chatId: d, text: 'non attends', said: true });
    assert.deepStrictEqual(await waits(d), [false], '« attends » arrête l\'envoi');
    await wait(500);
    assert.strictEqual(box.mails.length, 1);

    // une seule demande n'envoie jamais deux mails différents
    const e = await turn('Envoie un mail à Paul');
    await card(e, { subject: 'Un' });
    assert.ok(!(await card(e, { subject: 'Deux' })).auto);
    assert.deepStrictEqual(await waits(e), [false, false], 'lequel ? les deux attendent');
    await wait(500);
    assert.strictEqual(box.mails.length, 1);
    await reader.cancel();
    await screens({ srv, M, box, wait, card });
  } finally { A.LIMITS.autoSend = was; await s.close(); await box.close?.(); }
  console.log(`ENVOI DEMANDÉ : ${GO.length} phrases partent, ${WAIT.length} attendent ; nommé, connu, dit par lui`);
})().catch((e) => { console.error(e); process.exit(1); });
