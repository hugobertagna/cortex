// Ce qui est dit à voix haute (lib/aloud.js) : le mode vocal du téléphone et Siri disent peu, l'écran garde tout. Les
// mots dits sont comptés pour les trois réponses qu'il a trouvées trop longues (noms et montants inventés), puis par le
// vrai serveur, avec de faux agendas et un modèle joué. Aucun son. Ce que le vrai Claude écrit se juge à l'oreille.
'use strict';
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { start, day } = require('./fakes/direct');
const { listener, short, whenSaid, shorten, wants, count, sentenceEnd } = require(repo + '/lib/aloud');
const { toSay } = require(repo + '/lib/siri');

const MORE = 'La suite est à l\'écran.';
const done = { type: 'done' };
const words = (s) => (s.match(/\s*\S+/g) || []).map((delta) => ({ type: 'text', delta }));
const own = (delta, say = delta) => ({ type: 'text', delta, own: say });
const heardIn = (evs) => evs.filter((e) => e.type === 'say').map((e) => (e.more ? MORE : e.text)).filter(Boolean).join(' ');
// events : un texte arrive mot à mot
function play(events, o = {}) {
  const out = [];
  const emit = listener({ out: (e) => out.push(e), ...o });
  for (const e of events.flatMap((x) => (typeof x === 'string' ? words(x) : [x]))) emit(e);
  const said = heardIn(out);
  return { said, n: count(said), out, shown: out.filter((e) => e.type === 'text').map((e) => e.delta).join('') };
}
const say = (text, o) => play([text, done], o).said;

function heard() {
  // ---------- les trois réponses trop longues ----------
  const CARD = 'À valider : ajouter « Repas chez les Morel », vendredi 25 à 12 h. Je valide ?';
  const cards = () => [{ type: 'event', title: 'Repas chez les Morel' }];
  const spent = 'En décembre, tu as dépensé 86,30 € au restaurant, en deux fois : 52,10 € à la Brasserie du Port le 6, et 34,20 € au Petit Four le 14. Tu dépasses ton budget de 80 € de 6,30 €. C\'est quand même 50,26 € de moins qu\'à la même date en novembre.';
  let r = play([own('C\'est dans ton agenda : Repas chez les Martin, jeudi 24 à 19 h 30, Travail (iCloud)', 'C\'est noté, ce soir à 19 h 30.'), { type: 'tool' },
    'Pour le deuxième, j\'ai compris « demain midi, repas chez les Morel » et je l\'ai mis à midi le 25. Il attend ton accord.', own(CARD), done], { cards });
  assert.strictEqual(r.said, `C'est noté, ce soir à 19 h 30. ${CARD}`, 'une fois chaque chose');
  assert.ok(r.n <= 25, String(r.n));
  assert.match(r.shown, /Travail \(iCloud\)[\s\S]*j'ai compris/, 'l\'écran garde tout');
  r = play([spent, done]);
  assert.strictEqual(r.said, `En décembre, tu as dépensé 86,30 € au restaurant, en deux fois. Tu dépasses ton budget de 80 € de 6,30 €. ${MORE}`);
  assert.ok(r.n <= 25, String(r.n)); assert.strictEqual(r.shown, spent);
  r = play([{ type: 'tool' }, 'Le refus était une erreur de Cortex. Il a pris « Repas chez les Morel » pour un doublon, mais ce sont deux repas. J\'ai refait la demande, elle attend ton accord.', own(CARD), done], { cards });
  assert.strictEqual(r.said, CARD); assert.ok(r.n <= 15, String(r.n));

  // ---------- la limite ----------
  assert.strictEqual(say('86,30 € au restaurant ce mois-ci, 6,30 € au-dessus de ton budget.'), '86,30 € au restaurant ce mois-ci, 6,30 € au-dessus de ton budget.', 'une réponse courte : entière');
  assert.strictEqual(say('Oui'), 'Oui.');
  assert.strictEqual(say('Il pleut. Prends un parapluie. Et des bottes.'), `Il pleut. Prends un parapluie. ${MORE}`, 'deux phrases au plus');
  assert.strictEqual(say('Tu as trois contrôles :\n- Maths lundi\n- Physique mardi\n- Anglais jeudi\n\nSources : [[Cours/Planning]]'), 'Tu as trois contrôles : Maths lundi. Physique mardi. Anglais jeudi.', 'une courte liste : entière');
  assert.strictEqual(say('M. Dupont passe à 19 h 30 (sources : [[Mails/a]]). C\'est dans [[Cours/Suites|ta note]].'), 'M. Dupont passe à 19 h 30. C\'est dans ta note.', '« M. » ne finit rien, aucune source lue');
  assert.strictEqual(say('Le train est à 8 h.\n\n### Plus de détails\nVoie 3.\n\nSuite : Ajoute le train'), 'Le train est à 8 h.', 'ce qui est plié ou touché ne se dit pas');
  assert.strictEqual(say('| a | b |\n|---|---|\n| 1 | 2 |'), MORE, 'un tableau se regarde');
  // la dernière question toujours, et entière : le micro s'ouvre après elle
  const Q = 'Tu parles du dentiste de vendredi à 15 h 30, celui de la rue des Lilas, ou du contrôle chez l\'orthodontiste de samedi matin à 9 h, que tu as déplacé deux fois ce mois-ci ?';
  assert.strictEqual(say(Q), Q);
  assert.strictEqual(say(`Tu as deux rendez-vous. Le premier est loin. Le second est tout près. ${Q}`), `Tu as deux rendez-vous. Le premier est loin. ${Q}`);
  assert.strictEqual(play(['Tu veux y aller ?', own('À quelle heure ?'), done]).said, 'Tu veux y aller ? À quelle heure ?');
  assert.strictEqual(play([own('À quelle heure ?'), 'Il fera froid. Prends un manteau. Tu veux autre chose, comme la liste complète des affaires à prendre pour ce soir ?', done]).said.split('?').length, 2, 'une seule question');
  // jamais au milieu d'un montant, d'une heure ; jamais avant ce qui change le sens
  for (const s of [`${'Tu verras '.repeat(12)}à 12 h 30 ${'puis encore '.repeat(20)}fin.`, `${'Tu verras '.repeat(12)}1 234,50 € ${'puis encore '.repeat(20)}fin.`]) {
    const t = shorten(s); assert.ok(count(t) <= 26, t); assert.doesNotMatch(t, /(?:\d|\bà|\bh|€)\.$/, t);
  }
  const rule = 'Le magasin est ouvert, sauf le lundi, le mardi matin et tous les jours fériés de la région pendant les vacances scolaires de cette année.';
  assert.strictEqual(say(rule), rule, 'la condition reste avec la règle');
  assert.strictEqual(shorten('Le train de 8 h 12 part de la voie trois, qui est au fond de la gare après les escaliers du grand hall, à gauche des guichets, puis il faut encore marcher.'), 'Le train de 8 h 12 part de la voie trois, qui est au fond de la gare après les escaliers du grand hall.');
  // ce qui n'a pas été fait : toujours dit, entier, même sans place
  const bad = 'Je n\'ai pas pu supprimer « Repas chez les Martin » de l\'agenda Travail, parce que cet agenda est partagé avec toi en lecture seule par quelqu\'un d\'autre que toi, et je ne peux rien y changer.';
  assert.strictEqual(say(`Il pleut. Il vente. Il neige. ${bad}`), `Il pleut. Il vente. ${bad} ${MORE}`);
  for (const t of ['Le mail n\'est pas parti.', 'La suppression a échoué.', 'Je n\'ai rien envoyé.', 'Rien n\'a été ajouté.']) assert.strictEqual(play([`${t} Il attend.`, own(CARD), done], { cards }).said, `${t} ${CARD}`, t);
  // rien d'écrit : jamais une phrase qui laisse croire le contraire
  const LIES = ['C\'est ajouté, demain à 12 h.', 'C\'est fait !', 'J\'ai bien envoyé le mail à Paul.', 'Je l\'ai supprimé.', 'Voilà, c\'est noté.', 'Ton rendez-vous est bien déplacé.', 'Le repas est ajouté à ton agenda.', 'Je t\'ai mis le dentiste à 10 h.'];
  for (const t of LIES) {
    assert.strictEqual(say(t), 'Je n\'ai rien fait.', t);
    assert.strictEqual(play([t, own(CARD), done], { cards }).said, CARD, t);
    assert.strictEqual(play([own('Pas ajouté : réseau.'), t, done]).said, 'Pas ajouté : réseau.', t);
  }
  for (const t of ['Le cours est déplacé à 10 h.', 'Paul a envoyé un mail hier.', 'C\'est bien demain.', 'Tu veux que je l\'ajoute ?', 'Le devoir est noté sur 20.']) assert.strictEqual(say(t), t, t);
  assert.strictEqual(say('Oui, je l\'ai ajouté mardi.', { ask: 'Tu as ajouté le dentiste ?' }), 'Oui, je l\'ai ajouté mardi.', 'une question sur avant');
  assert.strictEqual(play([{ type: 'tool', write: true }, 'J\'ai modifié la cellule B2.', done]).said, 'J\'ai modifié la cellule B2.', 'le fichier ouvert, vraiment modifié');
  // il demande à entendre plus
  for (const t of ['Lis-moi le mail de Paul', 'relis-le', 'Explique-moi pourquoi', 'Donne-moi le détail', 'la suite', 'continue']) assert.ok(wants(t), t);
  for (const t of ['Combien j\'ai dépensé au restaurant ?', 'ajoute lisse-cheveux à ma liste', 'Qu\'est-ce que j\'ai demain ?']) assert.ok(!wants(t), t);
  assert.strictEqual(say(spent, { ask: 'lis-moi tout' }), spent);
  assert.ok(play(['Une phrase assez courte. '.repeat(90), done], { ask: 'lis-moi le mail' }).n <= 156);
  // jamais muet ; interrompu : rien de plus
  assert.strictEqual(say('La carte attend ton accord.', { cards }), 'La carte attend ton accord.', 'personne ne l\'a lue : dit quand même');
  assert.strictEqual(play(['Il fait beau. Tu peux', { type: 'done', aborted: true }]).said, 'Il fait beau.');
  // avec une carte, une autre réponse reste dite
  assert.strictEqual(play(['Le restaurant ferme à 22 h. La carte attend ton accord.', own(CARD), done], { cards }).said, `Le restaurant ferme à 22 h. ${CARD}`);
  assert.strictEqual(sentenceEnd('Rendez-vous à 12 h. Puis'), 'Rendez-vous à 12 h.'.length); assert.strictEqual(sentenceEnd('Tu dois 12.'), 0, 'peut-être « 12.50 »');
  const t0 = Date.now(); say('a, '.repeat(20000)); say('```\n' + 'a = 1.\n'.repeat(1500) + '```\n'); wants('lis '.repeat(20000)); assert.ok(Date.now() - t0 < 3000, 'un long texte ne bloque rien');
  // Siri : la même chose, et sa phrase à lui
  assert.strictEqual(toSay('Un long texte.', { aloud: 'Court. La suite est dans Cortex.' }).say, 'Court. La suite est dans Cortex.');
}

function lines() {
  const now = new Date(2026, 11, 24, 10);
  const at = (d, h, m = 0, month = 11) => new Date(2026, month, d, h, m).toISOString();
  const is = (x, want, n = now) => assert.strictEqual(whenSaid(x, n).replace(/[\u00a0\u202f]/g, ' '), want);
  is({ start: at(24, 19, 30) }, 'ce soir à 19 h 30'); is({ start: at(24, 15) }, 'aujourd\'hui à 15 h'); is({ start: at(24, 12) }, 'ce midi'); is({ start: at(25, 12) }, 'demain midi');
  is({ start: at(28, 9) }, 'lundi à 9 h'); is({ start: at(31, 9) }, 'jeudi 31 à 9 h'); is({ start: at(25, 0), end: at(26, 0), allDay: true }, 'demain, toute la journée');
  is({ start: at(26, 0), end: at(30, 0), allDay: true }, 'samedi 26 au mardi 29 décembre'); is({ start: at(25, 14), end: at(25, 16), until: true }, 'demain de 14 h à 16 h');
  is({ start: at(24, 12) }, 'aujourd\'hui jeudi midi', new Date(2026, 11, 24, 1)); is({ start: at(25, 12) }, 'vendredi midi', new Date(2026, 11, 24, 1)); // la nuit, « demain » a deux sens
  const e = { type: 'event', what: 'add', title: 'Repas', where: 'Perso', fields: { title: 'Repas', start: at(24, 19, 30) } };
  const line = (x, o = {}) => short({ ...e, ...x }, { usual: 'Perso', now, ...o });
  assert.strictEqual(line(), 'C\'est noté, ce soir à 19 h 30.');
  assert.strictEqual(line({ where: 'Travail' }), 'C\'est noté, ce soir à 19 h 30, Travail.', 'un autre agenda que d\'habitude : nommé');
  assert.strictEqual(line({}, { named: true }), 'C\'est noté : Repas, ce soir à 19 h 30.', 'plusieurs : lequel');
  assert.strictEqual(line({ from: 'le mail « Inscription » de Mairie' }), 'C\'est noté : Repas, ce soir à 19 h 30, d\'après le mail.');
  assert.strictEqual(line({ what: 'move', where: '' }), 'C\'est déplacé : Repas, ce soir à 19 h 30.');
  assert.strictEqual(line({ once: 'Une seule fois : Cortex ne répète pas les rendez-vous.' }), 'C\'est noté, ce soir à 19 h 30. Une seule fois : Cortex ne répète pas les rendez-vous.');
  assert.strictEqual(short({ type: 'task', title: 'Pain', due: '2026-12-25' }, { now }), 'C\'est noté, pour demain.'); assert.strictEqual(short({ type: 'task', title: 'Pain' }, { now }), 'C\'est noté : Pain.');
  assert.strictEqual(line({ what: 'delete' }), '', 'supprimé : la ligne entière');
  assert.strictEqual(short({ type: 'task_done', title: 'Pain' }), '', 'cochée : la ligne entière dit laquelle');
}

// le vrai chemin : /api/ai/chat en mode vocal
async function route() {
  const { F, M, srv, close } = await start(repo, scratch, { mails: (me) => [{ uid: 11, date: new Date(Date.now() - 864e5).toISOString(), from: { name: 'Moi', address: me }, to: [{ address: 'paul@exemple.fr' }], subject: 'Coucou', labels: ['Messages envoyés'], text: 'Salut Paul' }] });
  require(repo + '/lib/actions').LIMITS.autoSend = 600e3; // rien ne part pendant l'essai
  try {
    const ask = async (chat, text, steps, context = { voice: true }) => {
      M.script(steps);
      const r = await fetch(srv.url + '/api/ai/chat', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId: chat, text, said: true, context, cards: [] }) });
      const evs = (await r.text()).split('\n\n').filter((x) => x.startsWith('data: ')).map((x) => JSON.parse(x.slice(6)));
      return { evs, said: heardIn(evs), text: evs.filter((e) => e.type === 'text').map((e) => e.delta).join('') };
    };
    const act = (title, n, h, m = 0) => ({ name: 'prepare_action', input: { type: 'event', title, start: day(n, h, m).toISOString() } });
    const count1 = (re) => [...F.ics.values()].filter((x) => re.test(x.data)).length;
    // l'un est demandé, l'autre seulement proposé : une ligne, une carte, et le modèle qui redit les deux
    let r = await ask('caloud01', 'Ajoute repas chez les Martin demain à 19 h 30', [[act('Repas chez les Martin', 1, 19, 30), act('Goûter chez les Morel', 3, 12)],
      'C\'est ajouté. Pour le deuxième, j\'ai compris « goûter chez les Morel » et je l\'ai mis à midi. Il attend ton accord.']);
    assert.strictEqual(count1(/Martin/), 1);
    assert.match(r.said, /^C'est noté, demain à 19 h 30\. Goûter chez les Morel, \S+ midi\. Je valide \?$/);
    assert.match(r.text, /À valider : ajouter « Goûter chez les Morel », .* à 12 h\. Je valide \?$/, 'à l\'écran, la carte entière');
    assert.ok(count(r.said) <= 25, r.said);
    assert.match(r.text, /C'est dans ton agenda : Repas chez les Martin, .*iCloud/, 'à l\'écran, la ligne entière');
    assert.ok(r.evs.every((e) => !('own' in e)));
    r = await ask('caloud01', 'Je valide', []);
    assert.match(r.said, /^C'est noté, \S+ midi\.$/); assert.strictEqual(count1(/Morel/), 1);
    // le modèle dit que c'est fait, rien ne l'est
    r = await ask('caloud05', 'et demain, tu proposes quoi ?', ['C\'est ajouté à ton agenda.']);
    assert.strictEqual(r.said, 'Je n\'ai rien fait.');
    // une suppression : la carte dit quoi et quand ; validée, dite entière
    while (srv.accounts.running.has('ic')) await new Promise((x) => { setTimeout(x, 20); });
    await srv.accounts.sync('ic');
    const gone = [...srv.vault.items.values()].find((i) => i.kind === 'event' && /Morel/.test(i.title));
    r = await ask('caloud06', 'Supprime le goûter chez les Morel', [[{ name: 'prepare_action', input: { type: 'event_delete', event: gone.id } }], 'C\'est supprimé.']);
    assert.match(r.said, /^Supprimer « Goûter chez les Morel », .*12 h\. Je valide \?$/, 'ce qui part, en entier');
    r = await ask('caloud06', 'Je valide', []);
    assert.match(r.said, /^Supprimé : Goûter chez les Morel, .*12 h/);
    // « envoie-le » : à qui il part et son objet, dits par Cortex, même si le modèle se trompe ou n'en dit rien
    const ai = require(repo + '/lib/ai'); const real = ai.ask;
    ai.ask = async ({ chatId, emit }) => {
      const p = await fetch(srv.url + '/api/actions/propose', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json', 'X-Cortex-Chat': chatId }, body: JSON.stringify({ type: 'mail', to: 'paul@exemple.fr', subject: 'Samedi', body: 'Je viens samedi.' }) });
      assert.strictEqual(p.status, 200);
      emit({ type: 'text', delta: 'C\'est envoyé.' }); emit({ type: 'done' });
    };
    r = await ask('caloud07', 'Envoie un mail à paul@exemple.fr pour dire que je viens samedi', []);
    ai.ask = real;
    assert.ok(r.evs.length && (await (await fetch(`${srv.url}/api/actions?chat=caloud07`)).json()).actions[0].autoAt, 'le compte à rebours');
    assert.strictEqual(r.said, 'Le mail « Samedi » part à paul@exemple.fr dans 25 secondes. Dis « attends » pour l\'arrêter.');
    // une question de Cortex : entière, une fois
    r = await ask('caloud02', 'Ajoute coiffeur demain', [[{ name: 'prepare_action', input: { type: 'event', title: 'Coiffeur', start: day(1).toLocaleDateString('sv-SE') } }], 'À quelle heure veux-tu ton rendez-vous ?']);
    assert.match(r.said, /^[^?]*quelle heure \?$/i, r.said);
    // une longue réponse : tout à l'écran, peu à l'oreille ; à l'écrit, aucun événement de voix
    const long = 'Il fera beau demain. Le vent sera faible toute la journée. La mer sera calme. Pense à la crème.';
    r = await ask('caloud03', 'Quel temps demain ?', [long]);
    assert.deepStrictEqual([r.said, r.text], [`Il fera beau demain. Le vent sera faible toute la journée. ${MORE}`, long]);
    assert.strictEqual(r.evs[0].type, 'say', 'la page le sait avant le premier mot');
    r = await ask('caloud04', 'Quel temps demain ?', [long], {});
    assert.deepStrictEqual([r.evs.some((e) => e.type === 'say'), r.text], [false, long]);
  } finally { await close(); }
}

// ---------- a card, as it is asked about ----------
function cards() {
  const { heardOf } = require(repo + '/lib/assent');
  const now = new Date(2026, 11, 24, 12); const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).toISOString();
  const is = (a, want) => assert.strictEqual(heardOf(a, now), want);
  is({ type: 'event', title: 'Repas chez Zoé', start: at(25, 12) }, 'Repas chez Zoé, demain midi');
  is({ type: 'event', title: 'Repas', place: 'Voiron', start: at(24, 19, 30) }, 'Repas, ce soir à 19 h 30, Voiron');
  is({ type: 'event', title: 'Dentiste', start: at(28, 15), notes: 'x' }, 'Dentiste, lundi à 15 h, avec des notes');
  is({ type: 'event_update', current: { title: 'Dentiste', start: at(25, 14) }, start: at(28, 15) }, 'Modifier Dentiste, demain à 14 h : lundi à 15 h');
  is({ type: 'event_update', current: { title: 'Dentiste', start: at(25, 14), recurring: true }, title: 'Dentiste de Zoé' }, 'Modifier Dentiste, demain à 14 h, cette fois seulement : titre Dentiste de Zoé');
  is({ type: 'task', text: 'Acheter du pain', due: '2026-12-25' }, 'Tâche Acheter du pain, pour demain');
  // what touches someone else or cannot be taken back: its own words, whole
  const { lineOf } = require(repo + '/lib/assent');
  for (const a of [{ type: 'mail', subject: 'Samedi', to: 'paul@exemple.fr' }, { type: 'event_delete', current: { title: 'Dentiste', start: at(25, 14) } }, { type: 'mail_tidy', op: 'trash', items: [1, 2] }]) {
    assert.strictEqual(heardOf(a, now).toLowerCase(), lineOf(a, now).toLowerCase());
  }
}

(async () => { heard(); lines(); cards(); await route(); console.log('aloud: OK'); })().catch((e) => { console.error(e); process.exitCode = 1; });
