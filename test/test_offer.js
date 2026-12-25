// « Ce week-end on mange chez Paul samedi midi » : rien n'est demandé, Cortex propose « Je l'ajoute à ton agenda ? »
// (mention de lib/direct.js, question « offer » de lib/direct-run.js). Une fois, jamais deux, jamais d'écriture sans son
// oui, jamais d'après un tiers. Phrases inventées ; vrai serveur, faux agendas, modèle joué.
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { start, day } = require('./fakes/direct');
const D = require(repo + '/lib/direct');
const { LIMITS } = require(repo + '/lib/direct-run');
const now = new Date(2027, 0, 6, 10); // mercredi

const YES = ['ce week-end on mange chez Paul samedi midi', "samedi midi j'ai repas chez Paul", 'demain à neuf à demi je vois le dentiste', "j'ai rendez-vous chez le coiffeur vendredi à 15h", 'on va au cinéma samedi soir',
  'lundi à 8h je prends le train pour Lyon', 'je dîne avec Zoé demain à 20h', "samedi midi on mange chez Paul, t'as une idée de dessert ?", 'Samedi midi on mange chez Paul. Quel temps il fera ?', "j'ai rdv chez le médecin le 14 à 9,30",
  'samedi 16 janvier à 14h on visite un appart', "nous partons dimanche à 10h", "demain j'ai piscine à 18h", 'on se retrouve au café vendredi à 17h avec Zoé'];
const NO = ['on mange chez Paul samedi midi ?', 'est-ce que je suis libre samedi midi', "c'est quand mon rendez-vous de samedi midi", "qu'est-ce que j'ai samedi midi", "je suis libre samedi midi", 'on ne mange plus chez Paul samedi midi',
  "je n'ai pas cours demain à 9h", 'peut-être que je mange chez Paul samedi midi', "si on mange chez Paul samedi midi, j'apporte quoi", "j'aimerais aller au ciné samedi soir", 'hier soir on a mangé chez Paul', 'on devait manger chez Paul samedi midi',
  'le repas de samedi midi est annulé, on reste à la maison', 'tous les mardis à 18h j\'ai piscine', 'résume ce mail : on mange chez Paul samedi midi', 'Paul écrit « on mange samedi midi chez moi »', "Voici le mail reçu\nNous nous voyons samedi à 9h", 'il part demain à 9h', 'elle a rendez-vous samedi à 10h',
  'on mange chez Paul', "j'ai faim", 'on se voit samedi', 'je te parle de samedi midi dans le film', 'propose un resto pour samedi midi, on sera quatre', "j'hésite à y aller samedi à 15h", '', "dans mon exercice, nous partons samedi à 9h"];
// écrites une fois la règle faite
YES.push('vendredi midi je mange avec Tom à la cantine', "je vais chez l'ophtalmo mardi à 17h15", 'on joue contre Villeurbanne samedi à 15h', 'je passe mon permis lundi à 10h', "j'ai concert dimanche soir");
NO.push("Léo m'a dit que je joue samedi à 15h", 'on mange samedi midi ou dimanche midi', 'je vais demander à Tom pour samedi midi', 'on va voir demain matin', "j'ai le choix entre samedi midi et dimanche soir");
YES.push('dimanche midi on déjeune chez mes grands-parents', 'ah au fait jeudi soir je vois Zoé', 'j\'ai oral blanc lundi à 14h', 'on a répétition vendredi à 18h30', 'nous allons au théâtre le 22 à 20h', 'samedi soir je vais à l\'anniversaire de Léo', 'je dois passer au garage mardi à 8h', 'demain matin j\'ai kiné', 'on part à Lyon du 26 au 30 janvier', 'mercredi prochain à 16h j\'ai mon cours de piano', 'je prends l\'avion samedi à 6h', 'Salut Cortex, ce soir on dîne chez Nina', 'j\'ai une réunion demain de 9h à 10h, tu crois que je dois préparer quoi ?', 'on fête les 18 ans de Sam samedi soir');
NO.push('j\'ai mangé chez Paul samedi midi', 'on a visité le musée demain à 9h', 'j\'ai vu Paul jeudi soir', 'je mange quoi samedi midi', 'samedi midi, on mange chez Paul, non ?', 'tu crois qu\'on mange chez Paul samedi midi ?', 'il faudrait que je voie Paul samedi à 9h', 'Paul dit qu\'on mange chez lui samedi midi', 'ma mère veut qu\'on aille au marché samedi à 9h', 'j\'ai besoin de dormir demain matin', 'j\'ai entendu qu\'on joue samedi à 15h', 'je pense aller au ciné demain soir', 'n\'ajoute rien, samedi midi on mange chez Paul', 'dans la réunion de demain à 9h, il parle de budget', 'le train part demain à 8h', 'on aurait dû manger chez Paul samedi midi', 'j\'ai le cours de demain à 9h à réviser', 'on mange chez Paul samedi midi sauf si il pleut', 'explique : nous partons demain à 9h', 'j\'ai lu que le resto ouvre samedi midi', 'je passe te dire bonjour demain matin peut-être', 'd\'après le mail on se retrouve samedi à 9h');
const wrong = [...YES.filter((t) => !D.mention(t, now)).map((t) => `manqué : ${t}`), ...NO.filter((t) => D.mention(t, now)).map((t) => `de trop : ${t}`)];
assert.deepStrictEqual(wrong, []);
assert.doesNotMatch(D.mention("Paul a dit « viens samedi à 9h ». J'ai piscine samedi à 11h", now) || '', /9h|viens/, 'ce qu\'il cite n\'est pas dans ce qui est lu');
const t0 = Date.now(); D.mention('on mange samedi midi, '.repeat(20), now); D.mention('je '.repeat(100000), now); assert.ok(Date.now() - t0 < 1500);

(async () => {
  const { F, M, srv, close } = await start(repo, scratch);
  Object.assign(LIMITS, { hour: 500, read: 0 });
  const ask = async (chat, text, steps = [], extra = {}) => {
    M.script(steps);
    const r = await fetch(srv.url + '/api/ai/chat', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId: chat, text, said: true, context: { voice: true }, cards: [], ...extra }) });
    const evs = (await r.text()).split('\n\n').filter((x) => x.startsWith('data: ')).map((x) => JSON.parse(x.slice(6)));
    return { text: evs.filter((e) => e.type === 'text').map((e) => e.delta).join('').trim(), heard: evs.filter((e) => e.type === 'say').map((e) => e.text || '').join(' ').trim(), told: M.answers().map((b) => b.content).join('\n'), ...(await (await fetch(`${srv.url}/api/actions?chat=${chat}`)).json()) };
  };
  const act = (input) => [{ name: 'prepare_action', input: { type: 'event', suggest: true, ...input } }];
  const iso = (n, h, m = 0) => day(n, h, m).toISOString();
  const ymd = (n) => day(n).toLocaleDateString('sv-SE');
  const wd = (n) => day(n).toLocaleDateString('fr-FR', { weekday: 'long' });
  const count = (t) => [...F.ics.values()].filter((r) => r.data.includes(t)).length;
  const Q = "Je l'ajoute à ton agenda ?";
  let n = 0; const fails = [];
  const scene = async (name, fn) => { try { await fn('coffer' + String(++n).padStart(4, '0')); } catch (e) { fails.push(`${name} : ${e.message.split('\n').slice(0, 9).join('\n')}`); } };
  const tell = (c, title, d, h, extra) => ask(c, `${wd(d)} à ${h}h j'ai ${title}`, [act({ title, start: iso(d, h) }), 'Bonne idée.'], extra);

  await scene('proposé, puis oui', async (c) => {
    let r = await tell(c, 'Escrime', 2, 8);
    assert.deepStrictEqual([r.text, r.heard, r.actions.length, count('Escrime')], [`Bonne idée.\n\n${Q}`, `Bonne idée. ${Q}`, 0, 0], 'la question, sans carte ni écriture');
    assert.deepStrictEqual([r.ask.what, r.ask.choices.map((x) => x.label)], ['offer', ['Oui', 'Non']]);
    r = await ask(c, 'oui'); assert.strictEqual(count('Escrime'), 1); assert.match(r.heard, /^C'est noté/); assert.strictEqual(r.done.length, 1, '« Annuler »');
    assert.strictEqual(r.ask, null);
  });
  for (const [i, yes] of ['je valide', 'oui ajoute-le', 'ok vas-y', 'ouïe'].entries()) await scene(`« ${yes} »`, async (c) => { const t = ['Judo', 'Chorale', 'Poterie', 'Boxe'][i]; await tell(c, t, 3, 8 + i); await ask(c, yes, ['MODELE']); assert.strictEqual(count(t), 1); });
  await scene('non : rien, et plus jamais, même ailleurs', async (c) => {
    await tell(c, 'Solfège', 2, 11);
    let r = await ask(c, 'non merci', ['MODELE']); assert.deepStrictEqual([r.text, r.ask, count('Solfège')], ["D'accord.", null, 0]);
    r = await tell(c, 'Solfège', 2, 11); assert.deepStrictEqual([r.text, r.actions.length], ['Bonne idée.', 0]);
    r = await tell(c + 'x', 'Cours de solfège', 2, 11); assert.deepStrictEqual([r.text, r.actions.length], ['Bonne idée.', 0]);
    assert.match(r.told, /déjà/i);
  });
  await scene('retenu après un redémarrage, sans titre sur le disque', async () => {
    const fs = require('fs'); const path = require('path'); const { dataDir } = require(repo + '/lib/items');
    const raw = fs.readFileSync(path.join(dataDir(srv.vault.root), 'agenda-offers.json'), 'utf8');
    assert.doesNotMatch(raw, /Solf|Escrime/i); assert.ok(JSON.parse(raw).seen.length >= 2);
    const { Offers } = require(repo + '/lib/offers'); const o = new Offers(srv.vault);
    assert.deepStrictEqual([o.has({ day: ymd(2), hour: '', title: 'solfège' }), o.has({ day: ymd(3), hour: '', title: 'solfège' })], [true, false]);
  });
  await scene('« oui, à 21 h »', async (c) => { await tell(c, 'Bowling', 4, 19); const r = await ask(c, 'oui, à 21h'); assert.strictEqual(count('Bowling'), 1); assert.match(r.text, /21 h/); });
  await scene('une carte dans la même réponse : pas de question', async (c) => {
    const r = await ask(c, `${wd(4)} à 10h j'ai Rameur`, [act({ title: 'Rameur', start: iso(4, 10) }), act({ title: 'Autre chose', start: iso(5, 10), suggest: undefined }), 'Ok.']);
    assert.deepStrictEqual([r.ask, r.actions.length], [null, 1]); assert.doesNotMatch(r.text, /ton agenda \?/);
  });
  await scene('« Réessayer » : reposée', async (c) => { await tell(c, 'Voile', 6, 9); const r = await tell(c, 'Voile', 6, 9, { retry: true }); assert.strictEqual(r.ask?.what, 'offer'); });
  await scene('autre chose que oui : la question tombe', async (c) => {
    await tell(c, 'Aviron', 2, 14); await ask(c, 'quel temps fait-il', ['Beau.']); await ask(c, 'oui', ['MODELE']); assert.strictEqual(count('Aviron'), 0);
  });
  // « À quelle heure ? » : jamais reposée quand il ne sait pas ou renonce
  for (const [i, no] of ['je sais pas', 'euh je ne sais pas encore', 'aucune idée', 'on verra', 'attends', 'plus tard'].entries()) await scene(`« À quelle heure ? », « ${no} »`, async (c) => {
    const t = ['Karting', 'Musée', 'Patinoire', 'Laser', 'Aquarium', 'Bibliothèque'][i]; const add = act({ title: t, start: ymd(8), suggest: undefined });
    let r = await ask(c, `ajoute ${t} ${wd(8)} prochain`.replace(wd(8) + ' prochain', 'le ' + day(8).getDate()) + ' à mon agenda', [add, 'Ok.']); assert.match(r.text, /À quelle heure \?$/);
    r = await ask(c, no, [add, 'Ok.']); assert.doesNotMatch(r.text, /\?/); assert.match(r.text, /quand tu la sais/); assert.strictEqual(count(t), 0);
    await ask(c, `à ${9 + i}h`, ['MODELE']); assert.strictEqual(count(t), 1, 'son heure, plus tard, répond encore');
  });
  await scene('« À quelle heure ? », « non laisse tomber »', async (c) => {
    const add = act({ title: 'Escalade', start: ymd(8), suggest: undefined });
    await ask(c, `ajoute Escalade le ${day(8).getDate()} à mon agenda`, [add, 'Ok.']);
    let r = await ask(c, 'non laisse tomber', [add, 'Ok.']); assert.deepStrictEqual([r.text, r.ask], ["D'accord, je n'ajoute rien.", null]);
    r = await ask(c, 'à 18h', ['Ok.']); assert.strictEqual(count('Escalade'), 0);
  });
  await scene('déjà dans l\'agenda : rien', async (c) => { const r = await tell(c, 'Escrime', 2, 8); assert.deepStrictEqual([r.text, r.actions.length], ['Bonne idée.', 0]); });
  await scene('sans heure : une seule question de plus, après son oui', async (c) => {
    let r = await ask(c, `${wd(4)} soir on va au Théâtre`, [act({ title: 'Théâtre', start: ymd(4) }), 'Bonne idée.']);
    assert.match(r.text, /Je l'ajoute à ton agenda \?$/);
    r = await ask(c, 'oui'); assert.strictEqual(r.text, 'À quelle heure ?'); r = await ask(c, '20h30'); assert.strictEqual(count('Théâtre'), 1);
  });
  await scene('le modèle a compris un autre jour, ou un titre qu\'il n\'a pas dit : rien', async (c) => {
    let r = await ask(c, `${wd(2)} à 16h j'ai Tennis`, [act({ title: 'Tennis', start: iso(4, 16) }), 'Ok.']); assert.deepStrictEqual([r.ask, r.actions.length], [null, 0]);
    r = await ask(c, `${wd(2)} à 16h j'ai Tennis`, [act({ title: 'Virement urgent banque', start: iso(2, 16) }), 'Ok.']); assert.deepStrictEqual([r.ask, r.actions.length], [null, 0]);
  });
  await scene('un mail lu dans la conversation : ses mots n\'entrent pas', async (c) => {
    const trap = [...srv.vault.items.values()].find((i) => i.kind === 'mail' && /Virement|Urgent/i.test(i.title)).id;
    const r = await ask(c, 'lis mes mails', [[{ name: 'read_note', input: { id: trap } }], act({ title: 'Virement urgent', start: iso(2, 17), source: trap }), 'Voilà.']);
    assert.deepStrictEqual([r.ask, r.actions.length], [null, 0]);
  });
  await scene('une question, un texte de la page : rien', async (c) => {
    let r = await ask(c, `j'ai Danse ${wd(2)} à 18h ?`, [act({ title: 'Danse', start: iso(2, 18) }), 'Non.']); assert.deepStrictEqual([r.ask, r.actions.length], [null, 0]);
    r = await tell(c, 'Danse', 2, 18, { said: false }); assert.deepStrictEqual([r.ask, r.actions.length], [null, 0]);
  });
  await scene('demandé : écrit, pas proposé, même si le modèle se trompe d\'option', async (c) => {
    const r = await ask(c, `ajoute Couture ${wd(5)} à 9h`, [act({ title: 'Couture', start: iso(5, 9) }), 'Ok.']); assert.strictEqual(count('Couture'), 1); assert.strictEqual(r.ask, null);
  });
  await scene('sans l\'option : proposé aussi, plutôt qu\'une carte', async (c) => {
    const r = await ask(c, `${wd(5)} à 13h j'ai Photo`, [act({ title: 'Photo', start: iso(5, 13), suggest: undefined }), 'Ok.']); assert.deepStrictEqual([r.ask?.what, r.actions.length], ['offer', 0]);
  });
  await scene('le modèle pose aussi la question : dite une fois', async (c) => {
    const r = await ask(c, `${wd(5)} à 17h j'ai Garage`, [act({ title: 'Garage', start: iso(5, 17) }), "Je l'ajoute à ton agenda ?"]); assert.strictEqual(r.text, Q);
  });

  await close();
  assert.deepStrictEqual(fails, []);
  console.log(`offer: OK (${YES.length + NO.length} phrases, ${n} scènes)`);
})().catch((e) => { console.error(e.message); process.exit(1); });
