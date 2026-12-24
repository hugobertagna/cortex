// La suite d'une conversation (« plutôt demain », « et l'autre ? », « pareil ») : ce que Cortex vient d'écrire ou de
// montrer change, au lieu d'exister deux fois. Vrai serveur, faux agendas, modèle joué (test/fakes/direct.js).
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { start, day } = require('./fakes/direct');
const D = require(repo + '/lib/direct');
const { LIMITS } = require(repo + '/lib/direct-run');

// ---------- lire : seulement un jour ou une heure, autour d'un mot qui corrige ----------
const now = new Date(2027, 0, 6, 10);
for (const t of ['plutôt demain', 'non, demain', 'en fait demain', 'finalement à 10h', 'non pas à 9h, à 10h', 'plutôt à neuf à demi', 'plutôt à 9,30', 'mets-le plutôt demain', 'pardon, samedi', 'je voulais dire samedi à midi']) assert.deepStrictEqual(D.correction(t, now), { sure: true }, t);
// deux jours ou deux heures : jamais sûr, un événement ne va qu'à un seul moment
for (const t of ['plutôt demain et samedi', 'plutôt samedi et dimanche à 10h', 'non, à 10h et à 14h', 'finalement du 8 au 10 janvier']) assert.notStrictEqual(D.correction(t, now)?.sure, true, t);
for (const t of ['plutôt demain de 10h à 11h', 'plutôt demain soir à 8h']) assert.deepStrictEqual(D.correction(t, now), { sure: true }, t);
for (const t of ['demain', 'à 10h', 'et si on disait demain ?', 'plutôt demain ?']) assert.deepStrictEqual(D.correction(t, now), { sure: false }, t);
for (const t of ['et demain', 'demain aussi', 'ajoute demain à 10h', 'non', 'plutôt chez Paul', 'plutôt un autre jour', 'mets le dentiste plutôt demain', 'pareil samedi', '', 'non, il a dit demain']) assert.strictEqual(D.correction(t, now), null, t);

(async () => {
  const { F, M, srv, close } = await start(repo, scratch);
  Object.assign(LIMITS, { hour: 500, read: 0 });
  const post = async (p, body, h = {}) => { const r = await fetch(srv.url + p, { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  const ask = async (chat, text, steps = [], extra = {}) => {
    M.script(steps);
    const r = await fetch(srv.url + '/api/ai/chat', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId: chat, text, said: true, context: { voice: true }, cards: [], ...extra }) });
    const evs = (await r.text()).split('\n\n').filter((x) => x.startsWith('data: ')).map((x) => JSON.parse(x.slice(6)));
    return { text: evs.filter((e) => e.type === 'text').map((e) => e.delta).join('').trim(), ...(await (await fetch(`${srv.url}/api/actions?chat=${chat}`)).json()) };
  };
  const act = (input) => [{ name: 'prepare_action', input }];
  const iso = (n, h, m = 0) => day(n, h, m).toISOString();
  const ymd = (n) => day(n).toLocaleDateString('sv-SE');
  const stamp = (n, h, m = 0) => iso(n, h, m).replace(/[-:]|\.000/g, '');
  const at = (t) => [...F.ics.values()].filter((r) => r.data.includes(t)).map((r) => /DTSTART[^:]*:(\S+)/.exec(r.data)[1]);
  const idOf = async (t) => {
    for (let i = 0; i < 40; i++) {
      while (srv.accounts.running.has('ic')) await new Promise((r) => { setTimeout(r, 20); });
      await srv.accounts.sync('ic');
      const it = [...srv.vault.items.values()].find((x) => x.kind === 'event' && x.event.summary === t);
      if (it) return it.id;
    }
    throw new Error('introuvable : ' + t);
  };
  let n = 0;
  const NAMES = 'Kiné Piscine Garage Coiffeur Banque Escrime Poterie Judo Opticien Bricolage Chorale Vétérinaire Jardinage Photo Escalade Solfège Aviron Menuiserie Tennis Pharmacie Couture Théâtre Plombier Danse Mécanique Boxe Yoga Zumba Accordéon Broderie Cirque Dessin Équitation Flûte Guitare Harpe Imprimeur Judokas Kayak Luge Magie Natation Origami'.split(' ');
  const fails = [];
  const scene = async (name, fn) => { try { await fn(NAMES[n++], 'cfollow' + String(n).padStart(3, '0')); } catch (e) { fails.push(`${name} : ${e.message.split('\n').slice(0, 8).join('\n')}`); } };
  const add = (c, t) => ask(c, `ajoute ${t} le ${day(3).getDate()} à 9h`, [act({ type: 'event', title: t, start: iso(3, 9) }), 'Ok.']);

  // ce qui vient d'être écrit change, que le modèle dise « modifier » ou « créer »
  for (const [said, d, h, m] of [['plutôt demain', 1, 9, 0], ['finalement à 10h', 3, 10, 0], ['plutôt à dix heures trente', 3, 10, 30], ['non pas à 9h, à 10h', 3, 10, 0]]) {
    for (const how of ['event_update', 'event']) {
      await scene(`écrit, « ${said} » (${how})`, async (t, c) => {
        await add(c, t); assert.deepStrictEqual(at(t), [stamp(3, 9)]);
        const r = await ask(c, said, [act(how === 'event' ? { type: 'event', title: t, start: iso(d, h, m) } : { type: 'event_update', event: await idOf(t), start: iso(d, h, m) }), 'Ok.']);
        assert.deepStrictEqual([at(t), r.actions.length], [[stamp(d, h, m)], 0], r.text);
        assert.match(r.text, /^Déplacé/);
        assert.strictEqual((await post('/api/actions/undo', { id: r.done[0].id })).status, 200);
        assert.deepStrictEqual(at(t), [stamp(3, 9)], '« Annuler » rend l\'état d\'avant');
      });
    }
  }
  await scene('le modèle ne donne que le jour : l\'heure reste', async (t, c) => {
    await add(c, t);
    const r = await ask(c, 'plutôt demain', [act({ type: 'event', title: t, start: ymd(1) }), 'Ok.']);
    assert.deepStrictEqual(at(t), [stamp(1, 9)], r.text);
  });
  await scene('deux fois de suite', async (t, c) => {
    await add(c, t);
    await ask(c, 'plutôt demain', [act({ type: 'event', title: t, start: iso(1, 9) }), 'Ok.']);
    const r = await ask(c, 'non, à 11h', [act({ type: 'event', title: t, start: iso(1, 11) }), 'Ok.']);
    assert.deepStrictEqual(at(t), [stamp(1, 11)], r.text);
  });
  await scene('un doute : une carte « modifier », jamais un second rendez-vous', async (t, c) => {
    await add(c, t);
    const r = await ask(c, 'et si on disait demain ?', [act({ type: 'event', title: t, start: iso(1, 9) }), 'Ok.']);
    assert.deepStrictEqual([at(t), r.actions.map((a) => a.type)], [[stamp(3, 9)], ['event_update']]);
    await ask(c, 'je valide'); assert.deepStrictEqual(at(t), [stamp(1, 9)]);
  });
  await scene('le modèle comprend autre chose que lui : une carte', async (t, c) => {
    await add(c, t);
    const r = await ask(c, 'plutôt demain', [act({ type: 'event', title: t, start: iso(5, 9) }), 'Ok.']);
    assert.deepStrictEqual([at(t), r.actions.map((a) => a.type)], [[stamp(3, 9)], ['event_update']]);
  });
  await scene('un autre événement que celui qui vient d\'être écrit : une carte', async (t, c) => {
    await add('cautre' + n, t + 'bis'); const other = await idOf(t + 'bis');
    await add(c, t);
    const r = await ask(c, 'plutôt demain', [act({ type: 'event_update', event: other, start: iso(1, 9) }), 'Ok.']);
    assert.deepStrictEqual([at(t + 'bis'), r.actions.length], [[stamp(3, 9)], 1]);
  });
  await scene('une question entre les deux : ce n\'est plus la suite', async (t, c) => {
    await add(c, t); await ask(c, 'quel temps fait-il ?', ['Beau.']);
    const r = await ask(c, 'plutôt demain', [act({ type: 'event_update', event: await idOf(t), start: iso(1, 9) }), 'Ok.']);
    assert.deepStrictEqual([at(t), r.actions.length], [[stamp(3, 9)], 1]);
  });
  await scene('« ajoute … aussi demain » : bien un second', async (t, c) => {
    await add(c, t);
    await ask(c, `ajoute aussi ${t} demain à 9h`, [act({ type: 'event', title: t, start: iso(1, 9) }), 'Ok.']);
    assert.deepStrictEqual(at(t).sort(), [stamp(1, 9), stamp(3, 9)]);
  });
  await scene('un texte écrit par la page ne corrige rien', async (t, c) => {
    await add(c, t);
    const r = await ask(c, 'plutôt demain', [act({ type: 'event', title: t, start: iso(1, 9) }), 'Ok.'], { said: false });
    assert.deepStrictEqual([at(t), r.actions.length], [[stamp(3, 9)], 1]);
  });

  for (const how of ['event', 'event_update']) await scene(`« plutôt demain et samedi » (${how}) : jamais deux déplacements du même`, async (t, c) => {
    await add(c, t); const id = await idOf(t);
    const to = (d) => act(how === 'event' ? { type: 'event', title: t, start: iso(d, 9) } : { type: 'event_update', event: id, start: iso(d, 9) });
    const r = await ask(c, `plutôt demain et ${day(4).toLocaleDateString('fr-FR', { weekday: 'long' })}`, [to(1), to(4), 'Ok.']);
    assert.deepStrictEqual([at(t), r.actions.map((a) => a.type).sort()], [[stamp(3, 9)], how === 'event' ? ['event', 'event_update'] : ['event_update']], r.text);
    if (how === 'event') { await ask(c, 'les deux'); assert.deepStrictEqual(at(t).sort(), [stamp(1, 9), stamp(4, 9)]); }
  });
  await scene('un seul jour dit, deux déplacements du modèle : le premier seul', async (t, c) => {
    await add(c, t); const id = await idOf(t);
    const r = await ask(c, 'plutôt demain à 11h', [act({ type: 'event_update', event: id, start: iso(1, 11) }), act({ type: 'event_update', event: id, start: iso(5, 11) }), 'Ok.']);
    assert.deepStrictEqual([at(t), r.actions.length], [[stamp(1, 11)], 0]);
  });

  // une carte montrée : la nouvelle la remplace
  await scene('carte, « plutôt demain »', async (t, c) => {
    await ask(c, 'tu proposes quoi ?', [act({ type: 'event', title: t, start: iso(3, 13) }), 'Voilà.']);
    let r = await ask(c, 'plutôt demain', [act({ type: 'event', title: t, start: iso(1, 13) }), 'Ok.']);
    assert.deepStrictEqual([r.actions.map((a) => a.start), at(t)], [[iso(1, 13)], []]);
    r = await ask(c, 'je valide'); assert.deepStrictEqual(at(t), [stamp(1, 13)], r.text);
  });

  // deux cartes : l'une, puis « et l'autre ? »
  const TWO = ['Alpiniste', 'Bowling', 'Croisière', 'Dégustation', 'Échecs', 'Fanfare', 'Golf', 'Hockey', 'Igloo', 'Jonglage', 'Karting', 'Lutte', 'Marathon', 'Nautisme', 'Orgue', 'Patinage', 'Quilles', 'Rugby', 'Surf', 'Trampoline']; // deux noms par scène
  const two = (c, a, b) => ask(c, 'tu proposes quoi ?', [[...act({ type: 'event', title: a, start: iso(6, 7 + n % 12) }), ...act({ type: 'event', title: b, start: iso(7, 7 + n % 12) })], 'Voilà.']);
  await scene('« et l\'autre ? »', async (t, c) => {
    const [a, b] = TWO.splice(0, 2);
    await two(c, a, b);
    const ok = await ask(c, `ok pour ${a}`); assert.deepStrictEqual([at(a).length, at(b).length], [1, 0], ok.text);
    const r = await ask(c, "et l'autre ?", ['MODELE']);
    assert.match(r.text, new RegExp(`${b}.*Je valide \\?$`)); assert.strictEqual(at(b).length, 0, 'une question n\'est pas un accord');
    await ask(c, 'oui'); assert.strictEqual(at(b).length, 1);
  });
  await scene('« ok pour l\'autre »', async (t, c) => {
    const [a, b] = TWO.splice(0, 2);
    await two(c, a, b); await ask(c, `ok pour ${a}`);
    await ask(c, "ok pour l'autre aussi", ['MODELE']); assert.strictEqual(at(b).length, 1);
  });
  // « ok pour l'autre » : les mêmes barrières que « je valide »
  const MARKS = require(repo + '/lib/assent');
  const screen = async (c, more) => (await (await fetch(`${srv.url}/api/actions?chat=${c}`)).json()).actions.map((a) => ({ id: a.id, rev: a.rev || MARKS.mark(a), ...more }));
  for (const said of ["ok pour l'autre", "et l'autre ?"]) await scene(`« ${said} », carte en cours de modification`, async (t, c) => {
    const [a, b] = TWO.splice(0, 2);
    await two(c, a, b); await ask(c, `ok pour ${a}`);
    const r = await ask(c, said, ['MODELE'], { cards: await screen(c, { edited: true }) });
    assert.match(r.text, /^Tu es en train de modifier cette carte/); assert.deepStrictEqual([at(b).length, r.actions.length], [0, 1]);
  });
  await scene('« ok pour l\'autre », une autre version à l\'écran', async (t, c) => {
    const [a, b] = TWO.splice(0, 2);
    await two(c, a, b); await ask(c, `ok pour ${a}`);
    const r = await ask(c, "ok pour l'autre", ['MODELE'], { cards: await screen(c, { rev: 'vieille' }) });
    assert.match(r.text, /Je valide \?$/); assert.strictEqual(at(b).length, 0);
  });
  await scene('« ok pour l\'autre », un mail : relu, demandé', async (t, c) => {
    const [a] = TWO.splice(0, 1);
    await ask(c, 'tu proposes quoi ?', ['Voilà.']);
    for (const x of [{ type: 'event', title: a, start: iso(6, 20) }, { type: 'mail', to: 'lea@exemple.fr', subject: 'Bonjour', body: 'Un petit mot.' }]) assert.strictEqual((await post('/api/actions/propose', x, { 'X-Cortex-Chat': c })).status, 200);
    await ask(c, `ok pour ${a}`, [], { cards: await screen(c, {}) }); assert.strictEqual(at(a).length, 1);
    const r = await ask(c, "ok pour l'autre", ['MODELE'], { cards: await screen(c, {}) });
    assert.match(r.text, /Un petit mot.*Je valide \?$/s); assert.strictEqual(r.actions.length, 1);
  });
  await scene('« ok pour l\'autre », une suppression : relue, demandée', async (t, c) => {
    const [a] = TWO.splice(0, 1);
    await add('cs' + n, t); const id = await idOf(t);
    await ask(c, 'tu proposes quoi ?', [[...act({ type: 'event', title: a, start: iso(6, 21) }), ...act({ type: 'event_delete', event: id })], 'Voilà.']);
    await ask(c, `ok pour ${a}`);
    const r = await ask(c, "ok pour l'autre", ['MODELE'], { cards: await screen(c, {}) });
    assert.match(r.text, /supprimer.*Je valide \?$/s); assert.strictEqual(at(t).length, 1);
  });
  await scene('une réponse de Cortex entre les deux : « l\'autre » ne vaut plus', async (t, c) => {
    const [a, b] = TWO.splice(0, 2);
    await two(c, a, b); await ask(c, `ok pour ${a}`); await ask(c, 'annule');
    await ask(c, "ok pour l'autre", ['MODELE']); assert.strictEqual(at(b).length, 0);
  });
  await scene('« et l\'autre ? » sans carte validée avant : pour l\'assistant', async (t, c) => {
    const [a, b] = TWO.splice(0, 2);
    await two(c, a, b);
    assert.match((await ask(c, "et l'autre ?", ['MODELE'])).text, /MODELE/);
  });

  // deux heures à dire : « pareil »
  await scene('« pareil »', async (t, c) => {
    const [a, b] = TWO.splice(0, 2);
    await ask(c, `ajoute ${a} et ajoute ${b} demain`, [[...act({ type: 'event', title: a, start: ymd(1) }), ...act({ type: 'event', title: b, start: ymd(1) })], 'Ok.']);
    await ask(c, 'à 10h'); await ask(c, 'pareil', ['MODELE']);
    assert.deepStrictEqual([at(a), at(b)], [[stamp(1, 10)], [stamp(1, 10)]]);
  });

  await close();
  assert.deepStrictEqual(fails, []);
  console.log(`follow_up: OK (${n} scènes)`);
})().catch((e) => { console.error(e.message); process.exit(1); });
