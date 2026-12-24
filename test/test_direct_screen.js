// What Cortex writes and says itself (lib/direct-run.js) through the filter of an answer (lib/ai-screen.js), from the
// question to the page: its line whole and never under « Plus de détails », its question once, a reading (« third ») and
// « midi » handled as before, and « waiting » without the cards nothing waits for any more (lib/stale.js).
process.env.TZ = 'Europe/Paris';
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { start, day } = require('./fakes/direct');
const Answer = require(repo + '/public/answer');
const iso = (n, h, m) => day(n, h, m).toISOString();

(async () => {
  const { F, M, srv, close } = await start(repo, scratch);
  const view = async (chat) => (await fetch(`${srv.url}/api/actions?chat=${chat}`)).json();
  // a question asked in Cortex: what the page receives. steps: the model's script
  const ask = async (chat, text, steps = [], extra = {}) => {
    M.script(steps);
    const r = await fetch(srv.url + '/api/ai/chat', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId: chat, text, said: true, ...extra }) });
    const evs = (await r.text()).split('\n\n').filter((x) => x.startsWith('data: ')).map((x) => JSON.parse(x.slice(6)));
    return { text: evs.filter((e) => e.type === 'text').map((e) => e.delta).join(''), evs, ...(await view(chat)), calls: M.requests.length, told: M.answers().map((b) => b.content).join('\n') };
  };
  const act = (input) => [{ name: 'prepare_action', input }];
  const until = async (fn) => { for (let i = 0; i < 400; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('délai dépassé : ' + fn); };
  const fresh = async () => { await until(() => !srv.accounts.running.has('ic')); await srv.accounts.sync('ic'); };
  const seen = (re) => until(async () => { await fresh(); return [...srv.vault.items.values()].some((i) => i.kind === 'event' && re.test(i.title)); });
  const count = (re) => [...F.ics.values()].filter((r) => re.test(r.data)).length;
  const mail = (s) => [...srv.vault.items.values()].find((i) => i.kind === 'mail' && i.title === s).id;
  const chatId = (() => { let i = 0; return () => 'cscreen' + String(++i).padStart(3, '0'); })();
  try {
    // ---------- with the filter of an answer (lib/ai-screen.js): the line whole, outside of the fold, said once ----------
    let r = await ask(chatId(), 'ajoute vaccin demain à 16h et dis-moi où garer la voiture', [[{ text: 'Le parking est rue des Lilas.\n\n### Plus de détails\nIl ouvre à 7 h.\n' }, { name: 'prepare_action', input: { type: 'event', title: 'Vaccin', start: iso(1, 16) } }], "C'est ajouté : Vaccin demain à 16 h."]);
    let shown = Answer.parse(r.text);
    assert.match(shown.main, /^Le parking est rue des Lilas\.\n\nAjouté : Vaccin, .* à 16 h, iCloud$/); assert.strictEqual(shown.more, 'Il ouvre à 7 h.');
    const c = chatId();
    r = await ask(c, 'ajoute piano demain à mon agenda', [act({ type: 'event', title: 'Piano', start: iso(1, 12) }), 'À quelle heure ?\nChoix : Midi | 18 h']);
    shown = Answer.parse(r.text);
    assert.deepStrictEqual([r.text.trim(), shown.choices, r.ask.choices.length], ['À quelle heure ?', [], 3], 'une question, ses réponses une seule fois');
    r = await ask(c, 'Midi'); assert.match(r.text, /^Ajouté : Piano/); assert.strictEqual(r.calls, 0);
    assert.ok(r.evs.every((e) => !['third', 'image'].includes(e.type)), 'ce qui est pour Cortex ne va pas à la page');
    // a reading said to Cortex at once (« third »), though the page never sees it: what comes next keeps its card
    r = await ask(chatId(), 'fais une note Fiche passeport avec ce que dit le mail', [[{ name: 'read_note', input: { id: mail('Rendez-vous passeport') } }], act({ type: 'note', title: 'Fiche passeport', body: 'Venir au guichet 4.' }), 'Une carte.']);
    assert.deepStrictEqual([r.done.length, r.actions.length, r.evs.some((e) => e.type === 'third')], [0, 1, false]);

    // ---------- the cards still waiting, as the assistant reads them: not the one done another way (lib/stale.js) ----------
    const pendingFor = async () => (await (await fetch(`${srv.url}/api/actions/waiting`)).json()).cards.filter((x) => /Opticien/.test(x.title)).length;
    await ask(chatId(), 'ajoute opticien demain à 9h à mon agenda', [act({ type: 'event', title: 'Opticien', start: iso(1, 9) }), 'Une carte.'], { said: false });
    assert.strictEqual(await pendingFor(), 1);
    await ask(chatId(), 'ajoute opticien demain à 9h à mon agenda', [act({ type: 'event', title: 'Opticien', start: iso(1, 9) }), 'Ok.']);
    await seen(/Opticien/); await new Promise((ok) => setTimeout(ok, 600));
    assert.deepStrictEqual([count(/Opticien/), await pendingFor()], [1, 0], 'plus une carte en attente');
    console.log('direct screen: OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  await close();
  setTimeout(() => process.exit(), 300).unref();
})();
