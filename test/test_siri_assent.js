// « Je valide » par Siri (lib/siri.js, lib/assent-run.js) : le vrai serveur et sa porte, de faux agendas, un faux
// serveur de mail, un faux Mes Dépenses, un modèle joué. La carte est lue en entier, l'accord vaut une fois même si la
// réponse se perd, un mail attend et s'arrête, et l'argent reste fermé pour l'iPhone qui n'y a pas droit. Tout est
// inventé ; un vrai iPhone se vérifie à la main (docs/RECETTE.md).
'use strict';
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const http = require('http');
const [repo, scratch] = require('./env').args;
const { start, day } = require('./fakes/direct');
const { fakeSmtp } = require('./fakes/smtp');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const ai = require(repo + '/lib/ai');
const A = require(repo + '/lib/actions');
const { shutSpend, toSay, LIMITS } = require(repo + '/lib/siri');
LIMITS.hour = 500; // one iPhone asks more here than in an hour; the brake itself: test_siri_shortcut

const HOST = 'vm.exemple.ts.net'; const paul = 'paul@exemple.fr';
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const AMOUNT = /1[ \u00a0\u202f]?234[,.]56/;

// une dépense dite à la voix, d'un iPhone qui n'a pas droit à l'argent : la porte qu'aura lib/spend-say.js
async function expense() {
  require(repo + '/lib/routes/ai');
  const real = require.cache[require.resolve(repo + '/lib/routes/ai')];
  let wrote = 0; let got = null;
  const spendSay = { take: (chat, text) => (/€/.test(text) ? async () => { wrote++; return 'Ajouté.'; } : null), news: () => 'Resto, 12 €' };
  require.cache[real.id] = { ...real, exports: async (ctx) => { const { text } = await ctx.readBody(); const go = ctx.spendSay?.take('c', text); got = { say: go && await go(), news: ctx.spendSay?.news('c') }; } };
  delete require.cache[require.resolve(repo + '/lib/routes/siri')];
  const route = require(repo + '/lib/routes/siri');
  const run = async (allowed, text) => {
    const siri = { money: (id) => { assert.strictEqual(id, 'i1'); return allowed; }, ask: async (id, b, engine) => { await engine({ text: b.text }, {}); return { say: 'x' }; } };
    await route({ req: { headers: {}, cortexSiri: 'i1' }, res: { once() {} }, p: '/api/siri/ask', m: 'POST', siri, spendSay, readBody: async () => ({ text }), send: () => {} });
    return got;
  };
  const shut = await run(false, 'ajoute 12 € de resto'); assert.match(shut.say, /pas le droit de toucher à ton argent/); assert.deepStrictEqual([shut.news, wrote], ['', 0]);
  assert.strictEqual((await run(false, 'mes tâches')).say, null, 'le reste va à l\'assistant');
  assert.strictEqual((await run(true, 'ajoute 12 € de resto')).say, 'Ajouté.'); assert.strictEqual(wrote, 1);
  assert.strictEqual(shutSpend(spendSay).news(), '');
  require.cache[real.id] = real; delete require.cache[require.resolve(repo + '/lib/routes/siri')];
}

(async () => {
  await expense();
  const box = await fakeSmtp(); const app = await fakeApp();
  let { F, M, srv, root } = await start(repo, scratch, { smtp: box.port, server: { remote: true }, mails: (me) => [
    { uid: 11, date: new Date(Date.now() - 864e5).toISOString(), from: { name: 'Moi', address: me }, to: [{ address: paul }], subject: 'Coucou', labels: ['Messages envoyés'], text: 'Salut Paul' }] });
  const J = { 'X-Cortex': '1', 'Content-Type': 'application/json' };
  const pc = async (p, body, headers = {}) => { const r = await fetch(srv.url + p, body ? { method: 'POST', headers: { ...J, ...headers }, body: JSON.stringify(body) } : {}); const j = await r.json(); assert.ok(r.ok, `${p} : ${JSON.stringify(j)}`); return j; };
  // le modèle : ce qu'il prépare, par la porte de mcp.js, puis ce qu'il dit
  let plan = null; const asked = [];
  ai.ask = async ({ chatId, text, emit, vault, history }) => {
    asked.push({ text, history: JSON.stringify(history) });
    const { cards = [], say = 'Je ne sais pas.', money = false } = plan || {}; plan = null;
    for (const c of cards) await pc('/api/actions/propose', c, { 'X-Cortex-Chat': chatId });
    const m = money ? JSON.stringify(await vault.assistantMoney(chatId, { about: 'spent', month: '2026-03' })) : '';
    emit({ type: 'text', delta: m ? (AMOUNT.test(m) || m.includes('1234.56') ? 'Tu as dépensé 1 234,56 €.' : JSON.parse(m).say) : say });
    emit({ type: 'done' });
  };
  try {
    await pc('/api/remote/password', { password: 'mot de passe inventé' });
    const { id, key } = await pc('/api/siri/create', { name: 'iPhone inventé' });
    // lost : l'iPhone n'a rien reçu ('sent' : coupé dès l'envoi ; 'read' : coupé avant de lire la réponse)
    const siri = (text, { next = 'encore', chat, lost } = {}) => new Promise((ok, ko) => {
      const body = JSON.stringify({ text, next, chat });
      const r = http.request({ host: '127.0.0.1', port: srv.port, path: '/api/siri/ask', method: 'POST', headers: { Host: HOST, 'X-Forwarded-For': '100.64.1.9', Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (res) => {
        if (lost) { res.destroy(); ok(null); return; }
        let b = ''; res.setEncoding('utf8'); res.on('data', (d) => { b += d; }); res.on('end', () => { assert.strictEqual(res.statusCode, 200, b); ok(JSON.parse(b)); });
      });
      r.on('error', (e) => (lost ? ok(null) : ko(e)));
      r.end(body, () => { if (lost === 'sent') setTimeout(() => r.destroy(), 2); });
    });
    const count = (re) => [...F.ics.values()].filter((r) => re.test(r.data)).length;
    let n = 2;
    const EV = (title) => ({ type: 'event', title, start: day(++n, 15).toISOString() });
    const MAIL = (subject, body = 'Bonjour, je serai là samedi.', to = paul) => ({ type: 'mail', to, subject, body });
    const propose = (cards, say = 'Voilà.', o) => { plan = { cards: [].concat(cards), say }; return siri('Et demain, tu proposes quoi ?' + ++n, o); };
    const cardsOf = async (r) => (await pc('/api/actions?chat=' + r.chat)).actions;

    // la carte est lue, la réponse suivante vaut l'accord ; « La carte est dans Cortex » n'est plus dit
    let r = await propose(EV('Dentiste'));
    assert.match(r.say, /(?:^|\. )Dentiste, .* à 15 h\. Je valide \?$/); assert.doesNotMatch(r.say, /À valider/); assert.doesNotMatch(r.say, /est dans Cortex/); assert.strictEqual(r.more, 'encore');
    let q = asked.length;
    r = await siri('Je valide'); assert.match(r.say, /^C'est noté, \S+ (?:midi|à 15 h)\.$/); assert.strictEqual(count(/Dentiste/), 1);
    // redits, à la relance ou dans la même boucle : la même réponse, ou rien ; jamais deux fois
    assert.strictEqual((await siri('Je valide', { next: 'début' })).say, r.say); assert.strictEqual(asked.length, q);
    await siri('Je valide'); assert.strictEqual(count(/Dentiste/), 1);
    for (const lost of ['sent', 'read']) {
      const title = 'Coiffeur ' + lost; await propose(EV(title));
      await siri('Je valide', { lost }); r = await siri('Je valide', { next: 'début' });
      assert.match(r.say, /^C'est noté, /, lost); assert.strictEqual(count(new RegExp(title)), 1, lost);
    }
    // heard wrong by the iPhone, right after the question
    await propose(EV('Mercerie')); r = await siri('Allez, je te plaigne.'); assert.match(r.say, /^Dis oui ou non\.$/); assert.strictEqual(count(/Mercerie/), 0);
    r = await siri('Ouïj balide.'); assert.strictEqual(count(/Mercerie/), 1, r.say);
    await propose(EV('Garage')); await Promise.all([siri('Je valide'), siri('Je valide'), siri('je valide !')]); assert.strictEqual(count(/Garage/), 1, 'trois fois ensemble');
    r = await siri('Annule'); assert.strictEqual(count(/Garage/), 0, r.say);

    // Siri a mangé « Ajoute » : écrit tout de suite, sans carte, et « annule » l'enlève ; la phrase renvoyée ne l'écrit pas
    // deux fois. Après une question de Cortex, ou au moindre doute, rien n'est écrit
    const lone = async (words, title, o) => { plan = { cards: [{ type: 'event', title, start: day(9, 10).toISOString() }], say: 'Voilà.' }; return siri(words, o); };
    const d9 = day(9); const at10 = `le ${d9.getDate()} ${d9.toLocaleDateString('fr-FR', { month: 'long' })} à 10h`;
    await siri('Bonjour', { chat: 'cneuve0009' });
    r = await lone(`Un rendez-vous chez le podologue ${at10}`, 'Podologue', { next: 'début' }); assert.strictEqual(count(/Podologue/), 1, r.say); assert.doesNotMatch(r.say, /valide|\?/); assert.match(r.say, /^C'est noté, .* à 10 h/);
    assert.match(asked.at(-1).text, /^Ajoute un rendez-vous chez le podologue /); q = asked.length;
    await siri(`Un rendez-vous chez le podologue ${at10}`, { next: 'début' }); assert.deepStrictEqual([asked.length, count(/Podologue/)], [q, 1]);
    r = await siri('Annule'); assert.strictEqual(count(/Podologue/), 0, r.say);
    for (const words of [`Le rendez-vous chez le notaire ${at10}`, `Un rendez-vous chez le notaire ${at10} si je peux`, `J'ai un rendez-vous chez le notaire ${at10} ?`]) { r = await lone(words, 'Notaire'); assert.strictEqual(count(/Notaire/), 0, `${words} : ${r.say}`); await siri('Non'); }
    plan = { say: 'Quel rendez-vous veux-tu supprimer ?' }; await siri('Supprime un rendez-vous');
    r = await lone(`Un rendez-vous chez le notaire ${at10}`, 'Notaire'); assert.strictEqual(count(/Notaire/), 0, 'une réponse, pas une demande : ' + r.say); assert.doesNotMatch(asked.at(-1).text, /^Ajoute/); await siri('Non');

    // une longue réponse ne coupe jamais la question
    r = await propose(MAIL('Samedi', 'Une phrase du mail. '.repeat(30)), 'Une phrase assez courte. '.repeat(60));
    assert.match(r.say, /^Une phrase assez courte\. Une phrase assez courte\. Envoyer le mail « Samedi » à paul@exemple\.fr\. Il dit : Une phrase/); assert.match(r.say, /Je valide \?$/);
    r = await siri('Non'); assert.match(r.say, /rien n'est validé/); assert.strictEqual(r.more, 'encore');
    // trop de texte pour être entendu : rien à valider ici, un « je valide » ne vaut rien
    r = await propose([1, 2, 3, 4].map((i) => MAIL('Long ' + i, 'Une phrase du mail. '.repeat(30)))); assert.match(r.say, /trop longues à lire/); assert.doesNotMatch(r.say, /\?/);
    r = await siri('Je valide'); assert.match(r.say, /trop longues à lire/); assert.ok((await cardsOf(r)).every((a) => !a.autoAt)); assert.strictEqual(box.mails.length, 0);

    // le raccourci relancé : personne ne sait si la question a été entendue, elle est relue d'abord
    r = await siri('Bonjour', { chat: 'cneuve0001' }); // une conversation neuve, sans les cartes d'avant
    await propose(EV('Piscine'));
    r = await siri('Oui', { next: 'début' }); assert.match(r.say, /Piscine.*Je valide \?$/); assert.strictEqual(count(/Piscine/), 0);
    r = await siri('Oui parfait merci'); assert.match(r.say, /^C'est noté, /); assert.strictEqual(count(/Piscine/), 1, 'un accord, même avec « merci »');
    // « merci » seul finit : la question ne vaut plus
    await propose(EV('Musée')); assert.strictEqual((await siri('Merci')).more, 'fin');
    r = await siri('Oui'); assert.strictEqual(count(/Musée/), 0, r.say);
    r = await siri('Quel temps fait-il ?'); r = await siri('Oui'); assert.strictEqual(count(/Musée/), 0, 'une autre question est passée : ' + r.say);
    await siri('Non');

    // un mail : le délai de la voix, dit une fois, et « attends » ou « stop » l'arrête vraiment
    assert.strictEqual(A.LIMITS.autoSendVoice, 25e3);
    await siri('Bonjour', { chat: 'cneuve0002' }); await propose(MAIL('Samedi midi'));
    r = await siri('Je valide');
    assert.match(r.say, /part à paul@exemple\.fr dans 25 secondes/); assert.doesNotMatch(r.say, /quelques secondes/); assert.strictEqual(r.more, 'encore');
    let left = (await cardsOf(r))[0].autoAt - Date.now(); assert.ok(left > 24e3 && left <= 25e3 + r.say.length * A.LIMITS.letter, `25 secondes après l'avoir entendu : ${left}`);
    r = await siri('Attends'); assert.match(r.say, /ne part pas/); assert.strictEqual((await cardsOf(r))[0].autoAt, null);
    A.LIMITS.autoSendVoice = 700; A.LIMITS.letter = 0;
    const again = async () => { r = await siri('Je valide'); if (/Je valide \?$/.test(r.say)) r = await siri('Oui'); assert.match(r.say, /part à/); };
    for (const stop of ['Stop', 'Non', 'Laisse tomber', 'Attends attends']) {
      await again(); r = await siri(stop, { next: stop === 'Stop' ? 'début' : 'encore' }); assert.match(r.say, /ne part pas/, stop); await wait(900); assert.strictEqual(box.mails.length, 0, stop);
    }
    // l'accord perdu, redit : un seul mail
    r = await siri('Je valide'); assert.match(r.say, /Je valide \?$/);
    await siri('Oui', { lost: 'read' }); r = await siri('Oui', { next: 'début' }); assert.match(r.say, /part à/); await siri('Merci');
    for (let i = 0; i < 400 && !box.mails.length; i++) await wait(25);
    await wait(900); assert.strictEqual(box.mails.length, 1, 'parti une fois');
    // quelqu'un à qui il n'a jamais écrit : l'adresse est dite, puis demandée
    await propose(MAIL('Devis', 'Bonjour.', 'inconnu@exemple.net')); r = await siri('Je valide'); assert.match(r.say, /jamais écrit à inconnu@exemple\.net.*quand même \?$/); assert.strictEqual(box.mails.length, 1);
    r = await siri('Non'); assert.match(r.say, /rien n'est validé/);

    // l'argent : ouvert de base dans Cortex, fermé de base pour cet iPhone
    app.db.expenses = [{ id: 'e1', desc: 'Cours de voile', amount: 1234.56, category: 'Loisirs', date: '2026-03-04', note: '', myShare: null, sharedWith: '', eventId: null, hasPhoto: false, bankDate: null }];
    await srv.money.client.connect({ url: app.url, key: WRITE }); assert.strictEqual(srv.moneyAnswer.on(), true);
    const money = (o) => { plan = { money: true }; return siri('Combien j\'ai dépensé en mars ? ' + ++n, o); };
    r = await money(); assert.match(r.say, /pas le droit de toucher à ton argent/); assert.doesNotMatch(r.say, AMOUNT);
    await pc('/api/siri/set', { id, money: true }); r = await money(); assert.match(r.say, AMOUNT); const old = r.chat;
    // la vraie dépense dite (lib/spend-say.js) : allumé, une seule, même si l'iPhone n'a rien reçu et renvoie la phrase
    const spent = () => app.db.expenses.length; const had = spent(); const LUNCH = 'Ajoute 12,34 € de resto ce midi'; q = asked.length;
    await siri(LUNCH, { lost: 'read' }); r = await siri(LUNCH, { next: 'début' }); assert.match(r.say, /Ajoutée à Mes Dépenses : Resto, 12,34/); assert.strictEqual(spent(), had + 1);
    await siri(LUNCH); assert.strictEqual(spent(), had + 1, 'redite après la réponse'); await siri('Non');
    const TAXI = 'Ajoute 21,43 € de taxi ce midi'; await Promise.all([siri(TAXI, { lost: 'sent' }), siri(TAXI), siri(TAXI)]); await siri(TAXI, { next: 'début' }); assert.strictEqual(spent(), had + 2, 'trois envois ensemble');
    // éteint pendant sa question : elle n'est jamais redite, la réponse et « annule » n'écrivent rien
    const ODD = 'Ajoute 23,45 € de zorglub hier'; r = await siri(ODD); assert.match(r.say, /Zorglub.*catégorie/); assert.strictEqual(r.more, 'encore');
    await pc('/api/siri/set', { id, money: false });
    for (const [t, next] of [['', 'attends'], [ODD, 'début'], ['Loisirs', 'encore'], ['Je valide', 'encore'], ['Annule', 'encore'], ['Ajoute 12 € de resto', 'encore'], ['Quel temps fera-t-il ?', 'encore']]) {
      r = await siri(t, { next }); assert.doesNotMatch(r.say, /12,34|21,43|23,45|zorglub|catégorie/i, t); if (/^Ajoute/.test(t)) assert.match(r.say, /pas le droit de toucher à ton argent/);
    }
    assert.strictEqual(spent(), had + 2); assert.ok(!asked.slice(q).some((a) => /12,34|21,43|23,45|zorglub/i.test(a.text + a.history)), 'rien au modèle');
    await pc('/api/siri/set', { id, money: true });
    // éteint, puis Cortex redémarré : cette conversation ne revient ni à l'iPhone ni au modèle
    await pc('/api/siri/set', { id, money: false });
    r = await siri('Et par rapport à février ?'); assert.notStrictEqual(r.chat, old); assert.doesNotMatch(asked.at(-1).history, AMOUNT);
    await pc('/api/siri/set', { id, money: true }); r = await money({ chat: r.chat }); assert.match(r.say, AMOUNT); const last = r.chat; await pc('/api/siri/set', { id, money: false });
    await srv.close();
    srv = await require(repo + '/server').startServer({ vaultDir: root, port: 0, log: () => {}, remote: true });
    assert.ok((await pc('/api/ai/chat?id=' + last)).turns.some((t) => t.money), 'gardée pour la page');
    for (const chat of [last, undefined, last]) { r = await siri('C\'était combien déjà ? ' + ++n, { chat }); assert.ok(![old, last].includes(r.chat)); assert.doesNotMatch(asked.at(-1).history + r.say, AMOUNT); }
    r = await money({ chat: last }); assert.match(r.say, /pas le droit de toucher à ton argent/);
    console.log('siri_assent OK');
  } finally { await srv.close(); await F.close(); await M.close(); await box.close?.(); await app.close?.(); }
  // la question de Cortex seule compte : la même phrase écrite par le modèle, au milieu, ne la remplace pas
  assert.strictEqual(toSay('Je valide ? Non.', { question: 'À valider : x. Je valide ?' }).heard, false);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
