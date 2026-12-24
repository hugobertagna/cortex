// Une réponse sur l'argent, de la question à l'écran (vrai serveur, faux modèle, faux agenda, faux Mes Dépenses) : rien
// ne s'en perd dans la mise en forme (lib/ai-screen.js), rien n'en va sur le disque (réponse courte de Cortex, captures,
// bouton touché), et un montant lu n'est écrit sans carte (lib/direct-run.js) que si l'utilisateur l'a demandé.
'use strict';
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const [repo, scratch] = require('./env').args;
require('./fakes/clock'); // avant le serveur : l'heure se déplace
const { start, day } = require('./fakes/direct');
const { fakeApp, WRITE } = require('./fakes/mes-depenses');
const aiClaude = require(repo + '/lib/ai-claude');
const Answer = require(repo + '/public/answer');

const AMOUNT = /1[ \u00a0\u202f]?234[,.]56|123456/; // le seul montant de l'essai
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(40)]);
const files = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(path.join(d, f.name)) : [path.join(d, f.name)]));

(async () => {
  const { M, srv, root, dir, close } = await start(repo, scratch);
  const app = await fakeApp();
  const real = { status: aiClaude.status, ask: aiClaude.ask, forgetSession: aiClaude.forgetSession };
  try {
    app.db.expenses = [{ id: 'e1', desc: 'Cours de voile', amount: 1234.56, category: 'Loisirs', date: '2026-03-04', note: '', myShare: null, sharedWith: '', eventId: null, hasPhoto: false, bankDate: null }];
    await srv.money.client.connect({ url: app.url, key: WRITE });
    fs.writeFileSync(path.join(root, 'Courses.md'), '# Courses\n\n- du pain\n');
    fs.writeFileSync(path.join(root, 'Budget.md'), '# Budget\n\nRien encore.\n');
    await srv.vault.load?.();
    const head = { 'X-Cortex': '1', 'Content-Type': 'application/json' };
    const ask = async (chat, text, steps = [], more = {}) => {
      M.script(steps);
      const r = await fetch(srv.url + '/api/ai/chat', { method: 'POST', headers: head, body: JSON.stringify({ chatId: chat, text, said: true, ...more }) });
      const evs = (await r.text()).split('\n\n').filter((x) => x.startsWith('data: ')).map((x) => JSON.parse(x.slice(6)));
      const v = await (await fetch(`${srv.url}/api/actions?chat=${chat}`)).json();
      return { evs, ...v, text: evs.filter((e) => e.type === 'text').map((e) => e.delta).join(''), items: evs.filter((e) => e.type === 'sources').flatMap((e) => e.items), told: M.answers().map((b) => JSON.stringify(b.content)).join('\n') };
    };
    const kept = async (chat) => (await fetch(srv.url + '/api/ai/chat?id=' + chat)).json();
    const read = [{ name: 'read_my_money', input: { about: 'spent', month: '2026-03' } }];
    const all = () => files(root).filter((f) => f.endsWith('.md')).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    const disk = () => files(dir).filter((f) => !/index|semantic/.test(f)).filter((f) => AMOUNT.test(fs.readFileSync(f, 'latin1')));

    // ---------- éteint : la phrase et le bouton, même quand la réponse nomme une note ----------
    let r = await ask('creply0001', 'Combien j\'ai dépensé en mars ?', [read, 'Je ne peux pas encore lire ton argent.\n\nSources : [[Courses]]']);
    assert.match(r.text, /Je ne peux pas encore lire ton argent/);
    assert(r.items.some((s) => s.kind === 'money' && s.go.set), 'le bouton reste : ' + JSON.stringify(r.items));
    srv.moneyAnswer.set(true);

    // ---------- allumé : tout passe, le lien n'est jamais dans la partie repliée ----------
    r = await ask('creply0001', 'Combien j\'ai dépensé en mars ?', [[{ text: 'Je regarde tes dépenses.' }, ...read], 'Tu as dépensé **1 234,56 €** en mars.\n\n### Plus de détails\n\nUne ligne : Cours de voile.\n\nSources : [[Courses]]'], { retry: true });
    assert.match(r.told, AMOUNT, 'le total lu : ' + r.told);
    const p = Answer.parse(r.text);
    assert.match(p.main, /^Tu as dépensé \*\*1 234,56 €\*\* en mars\.$/, r.text);
    assert.match(p.more, /Cours de voile/);
    assert.deepStrictEqual(r.items.filter((s) => s.kind === 'money').map((s) => [s.go.month, s.go.set]), [['2026-03', undefined]]);
    assert.strictEqual((await kept('creply0001')).turns.length, 1, 'à la place du refus');
    assert.deepStrictEqual(disk(), [], 'rien sur le disque');

    // ---------- écrit sans carte seulement s'il l'a demandé ----------
    const add = (text) => [{ name: 'add_task', input: { text } }];
    r = await ask('creply0001', 'Ajoute une tâche : appeler Zoé', [add('Appeler Zoé, 1 234,56 €'), 'Voilà.']);
    assert(!AMOUNT.test(all()), 'pas dans les notes');
    assert.strictEqual(r.actions.length, 1, 'une carte à la place');
    assert.match(r.told, /un montant lu dans son argent/);
    r = await ask('creply0001', 'Ajoute une tâche : appeler Zoé', [add('Appeler Zoé'), 'Voilà.']);
    assert.match(all(), /Appeler Zoé/, 'sans montant, tout de suite comme avant');
    const act = (input) => [{ name: 'prepare_action', input }];

    // ---------- à 0 h 30, « demain » et un montant lu : une carte ; sans le montant, écrite pour le jour qui commence ----------
    const night = require(repo + '/lib/night');
    const { ymd } = require(repo + '/public/task-parse');
    const until = night.LIMITS.until;
    night.LIMITS.until = 5;
    process.env.CORTEX_TEST_CLOCK = String(day(1, 0, 30) - new Date()); // 0 h 30, la nuit qui vient
    assert(night.isNight(new Date()));
    const late = (text) => [{ name: 'add_task', input: { text, due: ymd(day(1)) } }]; // le « demain » du calendrier
    const cards = r.actions.length;
    r = await ask('creply0001', 'ajoute la tâche appeler mamie demain', [late('Appeler mamie, 1 234,56 €'), 'Voilà.']);
    assert.deepStrictEqual([r.actions.length, r.done.length, /mamie/i.test(all())], [cards + 1, 0, false], r.told);
    assert.match(r.told, /un montant lu dans son argent/);
    r = await ask('creply0001', 'ajoute la tâche appeler mamie demain', [late('Appeler mamie'), 'Voilà.']);
    assert.deepStrictEqual([r.actions.length, r.done.length, r.done[0].days.map((x) => x.day)], [cards + 1, 1, ['', ymd(day(1))]]);
    assert(all().split('\n').some((l) => /Appeler mamie/.test(l) && l.includes(ymd(day(0)))), 'pour le jour qui commence');
    delete process.env.CORTEX_TEST_CLOCK;
    night.LIMITS.until = until;
    const tomorrow = day(1, 12).toISOString();
    for (const a of [{ type: 'event', title: 'Coiffeur', notes: 'dépensé 1 234,56 €', start: tomorrow }, { type: 'note_add', note: 'Courses', body: 'du lait (1 234,56 €)' }, { type: 'note', title: 'Courses du mois', body: 'du lait, 1 234,56 €' }]) {
      const n = r.actions.length;
      r = await ask('creply0001', a.type === 'event' ? 'ajoute coiffeur demain à midi à mon agenda' : a.type === 'note' ? 'crée une note courses du mois avec du lait' : 'ajoute du lait à ma note Courses', [act(a), 'Voilà.']);
      assert.deepStrictEqual([r.actions.length, r.done.length, AMOUNT.test(all())], [n + 1, 0, false], a.type + ' : ' + r.told);
    }
    r = await ask('creply0001', 'combien pour la voile ? ajoute-le à ma note Budget', [act({ type: 'note_add', note: 'Budget', body: 'Voile : 1 234,56 €' }), 'Voilà.']);
    assert.strictEqual(srv.moneyAnswer.doubt('creply0001', 'x'), null);
    srv.moneyAnswer.begin('creply0001', 'combien pour la voile ? ajoute-le à ma note Budget');
    assert.strictEqual(srv.moneyAnswer.doubt('creply0001', { body: '1 234,56 €' }), null, 'il l\'a demandé');
    srv.moneyAnswer.begin('creply0001', 'note ce que ça coûte, 1 234,56 €');
    assert.strictEqual(srv.moneyAnswer.doubt('creply0001', { body: '1 234,56 €' }), null, 'son propre montant');
    srv.moneyAnswer.end('creply0001');

    // ---------- « midi », répondu par Cortex sans le modèle, dans la même conversation ----------
    r = await ask('creply0001', 'ajoute dentiste demain à mon agenda', [act({ type: 'event', title: 'Dentiste', start: tomorrow }), 'Je demande.']);
    assert(r.ask, r.text + r.told);
    r = await ask('creply0001', 'Midi');
    assert.match(r.text, /Ajouté : Dentiste/);
    // un bouton touché renvoie les mots de l'assistant : sans le montant sur le disque
    await ask('creply0001', 'Compare les 1 234,56 € avec février', ['Voilà : 1 234,56 € contre rien.'], { said: false });
    const turns = (await kept('creply0001')).turns;
    assert.deepStrictEqual(turns.slice(-2).map((t) => t.q), ['Midi', 'Compare les … € avec février']);
    assert.deepStrictEqual(disk(), [], 'toujours rien sur le disque');
    assert(JSON.parse(fs.readFileSync(path.join(dir, 'chats', 'creply0001.json'), 'utf8')).turns.every((t) => t.hidden));

    // ---------- éteint au milieu d'une conversation : les montants déjà dits ne repartent plus au moteur ----------
    const sent = () => JSON.stringify(M.requests.map((q) => q.messages));
    await ask('creply0005', 'Combien j\'ai dépensé en mars ?', [read, 'Tu as dépensé 1 234,56 €, surtout la voile.']);
    await ask('creply0005', 'et avant ?', ['Rien avant.']);
    assert.match(sent(), AMOUNT, 'allumé : la suite s\'en souvient');
    srv.moneyAnswer.set(false);
    await ask('creply0005', 'On part quand en balade ?', ['Samedi, vers le lac.']);
    assert(!AMOUNT.test(sent()) && !/surtout la voile/.test(sent()), 'éteint : ' + sent());
    await ask('creply0005', 'et on emporte quoi ?', ['De l\'eau.']);
    assert(!AMOUNT.test(sent()));
    assert.match(sent(), /vers le lac/, 'ce qui s\'est dit depuis, lui, revient');
    assert.match((await kept('creply0005')).turns[0].a, AMOUNT, 'l\'écran garde sa réponse');
    assert.deepStrictEqual(disk(), []);

    // ---------- une capture du navigateur, avec le compte Claude ----------
    let reads = false;
    aiClaude.status = async () => ({ loggedIn: true });
    // la même chose avec le compte Claude : ni sa session, ni l'échange redonné en texte
    const got = [];
    const forgot = [];
    const { forgetSession } = aiClaude;
    aiClaude.forgetSession = (c) => { forgot.push(c); forgetSession(c); };
    aiClaude.ask = async ({ history, resume, emit }) => { got.push({ history, resume, forgot: forgot.length }); emit({ type: 'text', delta: 'Oui.' }); emit({ type: 'done' }); };
    await ask('creply0005', 'il fera beau ?');
    assert.deepStrictEqual([AMOUNT.test(got[0].history), /vers le lac/.test(got[0].history), got[0].resume, got[0].forgot], [false, true, null, 1], 'une session neuve : ' + got[0].history);
    srv.moneyAnswer.set(true);
    await ask('creply0005', 'et le budget ?');
    assert.match(got[1].history, AMOUNT, 'rallumé : la conversation retrouve ses réponses');
    aiClaude.forgetSession = forgetSession;
    aiClaude.ask = async ({ chatId, emit }) => {
      if (reads) await srv.moneyAnswer.read(chatId, { about: 'spent', month: '2026-03' });
      emit({ type: 'image', bytes: PNG });
      emit({ type: 'text', delta: 'Voici la page.\n\n[[capture]]' });
      emit({ type: 'done' });
    };
    const shots = () => files(dir).filter((f) => f.includes('chat-shots')).length;
    assert((await ask('creply0002', 'montre-moi la page')).evs.some((e) => e.type === 'shot'));
    assert.strictEqual(shots(), 1, 'ailleurs, la capture se garde');
    reads = true;
    r = await ask('creply0003', 'cherche sur le web combien coûte la voile, et combien j\'ai payé');
    assert.deepStrictEqual([r.evs.some((e) => e.type === 'shot'), shots(), disk().length], [false, 1, 0], 'avec l\'argent, jamais');

    // ---------- le web fermé par la route, et ce qui a été lu compte comme le texte d'un tiers ----------
    const ways = [];
    aiClaude.ask = async ({ chatId, emit, web, onMoney }) => {
      const shut = Boolean(onMoney?.());
      ways.push([Boolean(web?.enabled), shut]);
      await srv.moneyAnswer.read(chatId, { about: 'spent', month: '2026-03' });
      emit({ type: 'third' });
      emit({ type: 'text', delta: 'Tu as payé 1 234,56 €.' });
      emit({ type: 'done' });
    };
    await fetch(srv.url + '/api/ai/web', { method: 'POST', headers: head, body: JSON.stringify({ enabled: true, sites: ['wikipedia.org'] }) });
    r = await ask('creply0004', 'La voile, c\'était quand ?');
    assert.match(r.text, AMOUNT);
    assert(!r.evs.some((e) => e.type === 'third'), 'interne');
    await ask('creply0004', 'et avant ?');
    assert.deepStrictEqual(ways, [[true, true], [false, false]], 'ouvert puis fermé par l\'outil, et fermé d\'avance ensuite');
    assert.deepStrictEqual(disk(), []);
    console.log('assistant money reply OK');
  } finally {
    Object.assign(aiClaude, real);
    app.server.close(); app.server.closeAllConnections();
    await close?.();
  }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
