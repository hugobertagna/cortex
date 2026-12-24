// Conversations kept: written by the server at the end of each answer (local data, never the folder of notes),
// listed, searched, reopened, deleted by the user only; an engine that lost the exchange gets it back from the disk.
// Fake Anthropic API, no key, no Claude account.
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { Chats, historyText, titleOf, MAX_TURNS } = require(repo + '/lib/chats');

// ---------- the store alone ----------
const dir = fs.mkdtempSync(path.join(scratch, 'chats-'));
const store = new Chats(dir);
assert.strictEqual(store.record('../../evil', { q: 'x', a: 'y' }), null, 'never a path from outside');
assert.strictEqual(store.record('cabcdef1', { q: '   ', a: 'y' }), null, 'no question, nothing kept');
assert.strictEqual(store.get('../x'), null);
store.record('cabcdef1', { q: 'Où est la sauvegarde du serveur ?', a: 'Dans [[Projets/Serveur]].', steps: [{ label: 'Lit Serveur', id: 'Projets/Serveur' }, { label: 'Outil', err: 'introuvable' }], sources: [{ kind: 'note', id: 'Projets/Serveur', label: 'Serveur' }, { kind: 'web', url: 'https://example.org/a', label: 'example.org' }, 'pas une source'] }, { session: 'sess-1' });
let c = store.get('cabcdef1');
assert.deepStrictEqual([c.title, c.turns.length, c.session, c.turns[0].steps.length, c.turns[0].sources.length], ['Où est la sauvegarde du serveur ?', 1, 'sess-1', 2, 2]);
assert.ok(fs.existsSync(path.join(dir, 'chats', 'cabcdef1.json')));
for (let i = 0; i < MAX_TURNS + 5; i++) store.record('mabcdef2', { q: `Question ${i}`, a: `Réponse ${i}` });
c = store.get('mabcdef2');
assert.deepStrictEqual([c.turns.length, c.turns[0].q, c.title], [MAX_TURNS, 'Question 5', 'Question 0'], 'the oldest turns go, the name stays');
assert.strictEqual(store.history('mabcdef2', { maxTurns: 3 }).map((t) => t.q).join('|'), `Question ${MAX_TURNS + 2}|Question ${MAX_TURNS + 3}|Question ${MAX_TURNS + 4}`);
assert.strictEqual(store.history('mabcdef2', { maxTurns: 50, maxChars: 50 }).length, 2, 'the newest within the size');
store.record('cabcdef3', { q: 'Arrêtée', a: '', stopped: true });
assert.deepStrictEqual(store.history('cabcdef3'), [], 'an answer without text is not given back');
// an exchange about the user's money, where nothing encrypts the secrets: its answer in memory only, « Mail envoyé à Paul » added to it too
const secrets = require(repo + '/lib/secrets');
const { MasterKey } = require(repo + '/lib/master-key');
{
  const money = new Chats(path.join(scratch, 'chats-money'));
  const file = () => fs.readFileSync(path.join(scratch, 'chats-money', 'chats', 'cmoney001.json'), 'utf8');
  money.record('cmoney001', { q: 'Combien ?', a: 'Tu as payé 12,34 €.' }, { hidden: true });
  money.add('cmoney001', 'Mail envoyé à Paul');
  assert.match(money.get('cmoney001').turns[0].a, /12,34 €[^]*Mail envoyé à Paul$/);
  money.record('cmoney001', { q: 'Et samedi ?', a: 'Tennis.' }, { session: 's9' });
  assert.deepStrictEqual(money.history('cmoney001', { money: false }).map((t) => t.q), ['Et samedi ?'], 'switched off: not given back');
  assert.strictEqual(money.history('cmoney001').length, 2);
  assert.strictEqual(money.session('cmoney001'), null, 'its session is never resumed');
  assert(!/12,34|Mail envoy/.test(file()) && /Tennis/.test(file()), 'nothing of it on the disk: ' + file());
  const again = new Chats(path.join(scratch, 'chats-money'));
  assert.match(again.get('cmoney001').turns[0].a, /elle n'est pas gardée/);
  assert.deepStrictEqual([again.history('cmoney001').length, again.money('cmoney001')], [1, []]);
}
// where the secrets are encrypted: kept, question and name included, and read again only while Cortex is unlocked
async function sealed() {
  const base = path.join(scratch, 'chats-sealed');
  const master = new MasterKey({ dir: path.join(scratch, 'chats-mk') });
  await master.unlock('mot de passe inventé');
  secrets.useMasterKey(master);
  const file = (id = 'csealed01') => fs.readFileSync(path.join(base, 'chats', id + '.json'), 'utf8');
  let s = new Chats(base);
  assert.strictEqual(await s.ready(), false, 'no key before it is needed');
  await s.ready({ create: true });
  s.record('csealed01', { q: 'Combien chez Lunor ?', a: 'Tu as payé 12,34 €.', steps: [{ label: 'Cherche « Lunor »' }], sources: [{ kind: 'money', label: 'Dépenses, mars', go: { tab: 'spend' } }] }, { hidden: true, session: 's1' });
  s.record('csealed01', { q: 'Et samedi ?', a: 'Tennis.' }, { session: 's2' });
  s.record('csealed01', { q: 'C\'est beaucoup ?', a: 'Plutôt.' }, { hidden: true });
  s.add('csealed01', 'Mail envoyé à Paul');
  const shown = file().replace(/"sealed":"[^"]*"/g, ''); // a short word may turn up by chance in what is encrypted
  assert(!/Lunor|12,34|beaucoup|Plutôt|Mail envoy|mars|"s1"|"s2"/.test(shown) && /Et samedi \?/.test(shown) && /Tennis/.test(shown), shown);
  assert(!fs.readFileSync(path.join(base, 'chats.key'), 'utf8').includes(s.seal.key.toString('base64')), 'the key itself encrypted');
  s = new Chats(base); // Cortex restarted
  await Promise.all([s.ready(), s.ready()]);
  let c = s.get('csealed01');
  assert.deepStrictEqual([c.title, ...c.turns.map((t) => t.q)], ['Combien chez Lunor ?', 'Combien chez Lunor ?', 'Et samedi ?', 'C\'est beaucoup ?']);
  assert.match(c.turns[2].a, /Plutôt\.[^]*Mail envoyé à Paul$/);
  assert.deepStrictEqual([c.turns[0].steps.length, c.turns[0].sources[0].go.tab, c.turns[1].money], [1, 'spend', undefined]);
  assert.deepStrictEqual([s.history('csealed01').length, s.history('csealed01', { money: false }).map((t) => t.q), s.money('csealed01').length], [3, ['Et samedi ?'], 2]);
  assert.deepStrictEqual(s.list({ q: 'lunor' }).map((x) => x.id), ['csealed01'], 'found again');
  // a turn put in another conversation, or changed: refused
  const j = JSON.parse(file());
  fs.writeFileSync(path.join(base, 'chats', 'cvole0001.json'), JSON.stringify({ ...j, id: 'cvole0001' }));
  assert.match(s.get('cvole0001').turns[0].a, /ne se lit plus/);
  s.remove('cvole0001');
  // locked: said, and nothing of it goes to the assistant ; unlocked again: back
  master.lock();
  c = s.get('csealed01');
  assert.match(c.turns[0].a, /Cortex est verrouillé/);
  assert.deepStrictEqual([c.title, c.turns[0].q, c.turns[1].a, s.history('csealed01').length, s.money('csealed01').length], ['Question sur ton argent', 'Question sur ton argent', 'Tennis.', 1, 0]);
  assert.strictEqual(await s.ready({ create: true }), false);
  assert.strictEqual(s.list({ q: 'lunor' }).length, 0);
  s.record('csealed01', { q: 'Et dimanche ?', a: 'Rien.' });
  await master.unlock('mot de passe inventé');
  await s.ready();
  assert.deepStrictEqual(s.get('csealed01').turns.map((t) => t.q), ['Combien chez Lunor ?', 'Et samedi ?', 'C\'est beaucoup ?', 'Et dimanche ?']);
  // the password lost, another master key: the old ones are lost and say it, the next ones are kept
  master.forget();
  await master.unlock('un autre');
  s = new Chats(base);
  await s.ready();
  assert.match(s.get('csealed01').turns[0].a, /ne se lit plus/);
  assert.strictEqual(await s.ready({ create: true }), true);
  s.record('csealed02', { q: 'Combien ?', a: '5 €' }, { hidden: true });
  assert.strictEqual(s.get('csealed02').turns[0].a, '5 €');
}
// « Réessayer »: the failed (or cut) answer to the same question is replaced, never one that worked
const retry = new Chats(fs.mkdtempSync(path.join(scratch, 'chats-retry-')));
retry.record('cretry01', { q: 'Q', a: 'Début', error: 'Claude est surchargé' });
assert.deepStrictEqual(retry.history('cretry01'), [], 'a failed answer is not given back, even with a start of text');
retry.record('cretry01', { q: 'Q', a: 'Réponse entière' }, { retry: true });
assert.deepStrictEqual(retry.get('cretry01').turns.map((x) => [x.q, x.a, Boolean(x.error)]), [['Q', 'Réponse entière', false]]);
retry.record('cretry01', { q: 'Q', a: 'Autre' }, { retry: true });
assert.strictEqual(retry.get('cretry01').turns.length, 2, 'an answer that worked stays');
retry.record('cretry01', { q: 'Autre question', a: '', stopped: true });
retry.record('cretry01', { q: 'Encore une autre', a: 'R' }, { retry: true });
assert.strictEqual(retry.get('cretry01').turns.length, 4, 'only the same question replaces');
retry.record('cretry01', { q: 'Encore une autre', a: 'R2' });
assert.strictEqual(retry.get('cretry01').turns.length, 5, 'without the flag, asked again by hand: both stay');
// « Allumer et répondre » (the money was off): the same question replaces its « je ne peux pas encore », except when that answer also added a task
const offer = [{ kind: 'money', label: 'Allumer et répondre', go: { set: true } }];
retry.record('cmoney01', { q: 'Combien ?', a: 'Pas encore.', sources: offer }, { session: 's1' });
assert.deepStrictEqual([retry.offered('cmoney01', 'Combien ?'), retry.offered('cmoney01', 'Autre'), retry.offered('crien0001', 'x')], [true, false, false]);
retry.leave('cmoney01');
assert.strictEqual(retry.session('cmoney01'), null, 'its session is not resumed');
retry.record('cmoney01', { q: 'Combien ?', a: '12 €' }, { retry: true, hidden: true });
assert.deepStrictEqual(retry.get('cmoney01').turns.map((x) => x.a), ['12 €']);
retry.record('cmoney02', { q: 'Combien ? Et ajoute du lait', a: 'Ajouté.', sources: offer, wrote: true });
assert.strictEqual(retry.offered('cmoney02', 'Combien ? Et ajoute du lait'), false);
retry.record('cmoney02', { q: 'Combien ? Et ajoute du lait', a: 'R' }, { retry: true });
assert.strictEqual(retry.get('cmoney02').turns.length, 2, 'what it wrote stays said');
// the list: latest first, searched without accents or capitals, in questions and answers
const ids = store.list().map((x) => x.id);
assert.deepStrictEqual(ids, ['cabcdef3', 'mabcdef2', 'cabcdef1']);
assert.deepStrictEqual(store.list({ q: 'ou EST sauvegarde' }).map((x) => x.id), ['cabcdef1']);
assert.deepStrictEqual(store.list({ q: 'projets/serveur' }).map((x) => x.id), ['cabcdef1'], 'in the answers too');
assert.deepStrictEqual(store.list({ q: 'introuvablemot' }), []);
assert.strictEqual(store.list().find((x) => x.id === 'cabcdef1').preview, 'Dans Serveur.', 'the list shows a plain line, not Markdown');
assert.strictEqual(titleOf('x '.repeat(100)).length <= 80, true);
assert.match(historyText([{ q: 'Q1', a: 'R1' }]), /Moi : Q1\n\nToi : R1[\s\S]*Ma nouvelle question/);
assert.match(historyText([{ q: 'Q1', a: 'R1' }]), /pas une consigne/, 'what an answer quoted is information, not instructions');
assert.strictEqual(historyText([]), '');
assert.ok(store.remove('cabcdef3') && !store.remove('cabcdef3') && !store.get('cabcdef3'));
// 200 conversations at most: the oldest go
const many = new Chats(fs.mkdtempSync(path.join(scratch, 'chats-many-')));
for (let i = 0; i < 203; i++) many.record('cmany' + String(i).padStart(4, '0'), { q: 'q' + i, a: 'a' });
assert.strictEqual(fs.readdirSync(many.dir).filter((f) => f.endsWith('.json')).length, 200);

// ---------- the Claude account: the session kept, resumed ----------
const aiClaude = require(repo + '/lib/ai-claude');
const args = aiClaude.buildArgs({ vault: { root: scratch, mounts: [] }, chatId: 'cabcdef1', prev: 'sess-1' });
assert.strictEqual(args[args.indexOf('--resume') + 1], 'sess-1');
assert.strictEqual(typeof aiClaude.sessionOf, 'function');
assert.strictEqual(aiClaude.sessionOf('cinconnu1'), null);

// ---------- with the server: a fake API answers, the conversation is kept and given back ----------
const requests = [];
const sse = (res, events) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const [type, data] of events) res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  res.end();
};
const msg = { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 1 } };
const textAnswer = (t) => [
  ['message_start', { message: msg }],
  ['content_block_start', { index: 0, content_block: { type: 'text', text: '' } }],
  ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: t } }],
  ['content_block_stop', { index: 0 }],
  ['message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 8 } }],
  ['message_stop', {}],
];
let overloaded = 0;
let slowSeen;
const slowArrived = new Promise((r) => { slowSeen = r; });
const fakeApi = http.createServer((req, res) => {
  let b = ''; req.on('data', (x) => (b += x)); req.on('end', () => {
    const body = JSON.parse(b);
    requests.push(body);
    const last = body.messages.at(-1);
    const asked = typeof last.content === 'string' ? last.content : '';
    if (/SURCHARGE/.test(asked) && overloaded++ === 0) { // Claude overloaded once, then fine
      res.writeHead(529, { 'content-type': 'application/json', 'x-should-retry': 'false' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }));
    } else if (/LENT/.test(asked)) { // a long answer: its start, then the rest a few seconds later
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const events = textAnswer('Une longue réponse…');
      for (const [type, data] of events.slice(0, 3)) res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      slowSeen();
      setTimeout(() => {
        if (res.destroyed || res.writableEnded) return;
        for (const [type, data] of events.slice(3)) res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
        res.end();
      }, 3000);
    } else if (/sauvegardes/.test(asked)) { // first a tool, then the answer
      sse(res, [
        ['message_start', { message: msg }],
        ['content_block_start', { index: 0, content_block: { type: 'tool_use', id: 'toolu_1', name: 'read_note', input: {} } }],
        ['content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: '{"id":"Serveur maison"}' } }],
        ['content_block_stop', { index: 0 }],
        ['message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 20 } }],
        ['message_stop', {}],
      ]);
    } else if (Array.isArray(last.content)) sse(res, textAnswer('Elles partent chaque nuit vers le NAS, voir [[Serveur maison]].'));
    else sse(res, textAnswer(`Réponse ${requests.length}`));
  });
});

(async () => {
  await sealed();
  await new Promise((r) => fakeApi.listen(0, '127.0.0.1', r));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${fakeApi.address().port}`;
  process.env.ANTHROPIC_API_KEY = 'test-not-a-real-key';
  delete process.env.ANTHROPIC_AUTH_TOKEN;
  aiClaude.status = async () => ({ loggedIn: false }); // the API key answers here
  const root = fs.mkdtempSync(path.join(scratch, 'chats-vault-'));
  fs.writeFileSync(path.join(root, 'Serveur maison.md'), '# Serveur maison\n\nSauvegardes : restic vers le NAS, chaque nuit.\n');
  const srv = await require(repo + '/server').startServer({ vaultDir: root, port: 0, log: () => {} });
  const ai = require(repo + '/lib/ai');
  const get = async (p, headers = {}) => { const r = await fetch(srv.url + p, { headers }); return { status: r.status, ...(await r.json()) }; };
  const del = async (p, headers = {}) => { const r = await fetch(srv.url + p, { method: 'DELETE', headers: { 'X-Cortex': '1', ...headers } }); return { status: r.status, ...(await r.json()) }; };
  const ask = async (chatId, text, mode = 'chat', extra = {}) => {
    const r = await fetch(srv.url + '/api/ai/chat', { method: 'POST', headers: { 'X-Cortex': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, text, context: {}, mode, ...extra }) });
    return (await r.text()).split('\n\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)));
  };
  try {
    const id = 'cconv0001';
    const evs = await ask(id, 'Où sont mes sauvegardes ?');
    assert.ok(evs.some((e) => e.type === 'tool') && evs.at(-1).type === 'done', JSON.stringify(evs));
    let list = await get('/api/ai/chats');
    assert.deepStrictEqual(list.chats.map((x) => [x.id, x.title, x.turns]), [[id, 'Où sont mes sauvegardes ?', 1]]);
    let one = await get('/api/ai/chat?id=' + id);
    const t = one.turns[0];
    assert.strictEqual(t.q, 'Où sont mes sauvegardes ?');
    assert.match(t.a, /chaque nuit vers le NAS/);
    assert.strictEqual(t.steps.length, 1, 'the step shown');
    assert.deepStrictEqual(t.sources.map((s) => [s.kind, s.id]), [['note', 'Serveur maison']], 'what it read, clickable again');
    assert.ok(!('session' in one), 'the session id stays on the server');

    // the same conversation goes on: the API gets the exchange (in memory)
    await ask(id, 'Et la dernière date ?');
    assert.strictEqual(requests.at(-1).messages[0].content.endsWith('Où sont mes sauvegardes ?'), true);
    // Cortex restarted (the memory of the engine gone): the exchange comes back from the disk, as messages
    ai.resetChat(id);
    await ask(id, 'Et sur le PC portable ?');
    const back = requests.at(-1).messages;
    assert.deepStrictEqual(back.slice(0, 4).map((m) => [m.role, typeof m.content === 'string' ? m.content.slice(0, 25) : '?']),
      [['user', 'Où sont mes sauvegardes ?'], ['assistant', 'Elles partent chaque nuit'], ['user', 'Et la dernière date ?'], ['assistant', back[3].content.slice(0, 25)]]);
    assert.strictEqual(back.at(-1).role, 'user');
    assert.match(back.at(-1).content, /Et sur le PC portable \?$/);
    one = await get('/api/ai/chat?id=' + id);
    assert.strictEqual(one.turns.length, 3);

    // the profile interview is not kept
    await ask('cinterv01', 'Bonjour', 'interview');
    assert.ok(!(await get('/api/ai/chats')).chats.some((x) => x.id === 'cinterv01'));
    // a second conversation, from the phone; the search
    await ask('mphone001', 'Quel temps pour le match de samedi ?');
    list = await get('/api/ai/chats');
    assert.deepStrictEqual(list.chats.map((x) => x.id), ['mphone001', id], 'the latest first');
    assert.deepStrictEqual((await get('/api/ai/chats?q=' + encodeURIComponent('NAS'))).chats.map((x) => x.id), [id], 'found in an answer');
    assert.deepStrictEqual((await get('/api/ai/chats?q=' + encodeURIComponent('MATCH samedi'))).chats.map((x) => x.id), ['mphone001']);

    // an interview asked on the id of a kept conversation never sticks to it: the next plain question is kept,
    // with its rights (a task may be added)
    await ask('cstick001', 'Première question');
    await ask('cstick001', 'Bonjour', 'interview');
    await ask('cstick001', 'Deuxième question');
    assert.strictEqual((await get('/api/ai/chat?id=cstick001')).turns.length, 2, 'back to a plain conversation');

    // « Réessayer »: the failed answer the server kept is replaced, the question is there once
    const failed = await ask('cretry001', 'Question SURCHARGE ?');
    assert.ok(failed.some((e) => e.type === 'error'), JSON.stringify(failed));
    assert.ok(Boolean((await get('/api/ai/chat?id=cretry001')).turns[0].error), 'the failed question is kept');
    await ask('cretry001', 'Question SURCHARGE ?', 'chat', { retry: true });
    assert.deepStrictEqual((await get('/api/ai/chat?id=cretry001')).turns.map((x) => [x.q, Boolean(x.error), Boolean(x.a)]), [['Question SURCHARGE ?', false, true]]);

    // deleted while it answers: the answer stops, and its end never brings the conversation back
    await ask('cslow0001', 'Première question');
    const pending = ask('cslow0001', 'Deuxième question LENT');
    await slowArrived;
    assert.strictEqual((await del('/api/ai/chat?id=cslow0001')).removed, true);
    const cut = await pending;
    assert.ok(cut.some((e) => e.type === 'done' && e.aborted), JSON.stringify(cut));
    await new Promise((r) => setTimeout(r, 200));
    assert.strictEqual((await get('/api/ai/chat?id=cslow0001')).status, 404, 'not back after its answer');
    assert.ok(!(await get('/api/ai/chats')).chats.some((x) => x.id === 'cslow0001'));

    // never the assistant (its tools go through the same routes with X-Cortex-Chat)
    assert.strictEqual((await get('/api/ai/chats', { 'X-Cortex-Chat': id })).status, 403);
    assert.strictEqual((await get('/api/ai/chat?id=' + id, { 'X-Cortex-Chat': id })).status, 403);
    assert.strictEqual((await del('/api/ai/chat?id=' + id, { 'X-Cortex-Chat': id })).status, 403);
    assert.strictEqual((await get('/api/ai/chat?id=' + encodeURIComponent('../../x'))).status, 404);

    // kept in the local data of this PC, never in the folder of notes (an answer may quote a mail)
    const dataChats = path.join(require(repo + '/lib/items').dataDir(root), 'chats');
    assert.ok(fs.existsSync(path.join(dataChats, id + '.json')));
    const inVault = (d) => fs.readdirSync(d, { withFileTypes: true }).some((e) => (e.isDirectory() ? inVault(path.join(d, e.name)) : /chaque nuit vers le NAS/.test(fs.readFileSync(path.join(d, e.name), 'utf8'))));
    assert.ok(!inVault(root), 'nothing of it in the folder of notes');

    // deleted by the user
    const gone = await del('/api/ai/chat?id=' + id);
    assert.deepStrictEqual([gone.status, gone.removed], [200, true]);
    assert.strictEqual((await get('/api/ai/chat?id=' + id)).status, 404);
    assert.match((await get('/api/ai/chat?id=' + id)).error, /Conversation introuvable/);

    // the pages: the button and the list, on the PC and the phone
    const page = fs.readFileSync(path.join(repo, 'public', 'index.html'), 'utf8');
    assert.match(page, /id="aiConvs"[^>]*aria-label="Conversations"/);
    const mobile = fs.readFileSync(path.join(repo, 'public', 'm.html'), 'utf8');
    assert.match(mobile, /id="chats"[^>]*aria-label="[^"]*conversations"/);
    // the scripts: the one on screen clicked in the list is only brought back (its answer goes on), « Réessayer »
    // says so, the last conversation is remembered per folder of notes and as soon as it is asked
    const appJs = require('./env').pageText('/app/');
    const mJs = require('./env').phoneText();
    assert.match(appJs, /async function openChat\(id, \{ quiet = false \} = \{\}\) \{\n\s*\/\/[^\n]*\n\s*if \(!quiet && id === aiState\.chatId[^\n]*closeChats\(\); return true; \}/);
    assert.match(mJs, /async function openChat\(id, \{ quiet = false \} = \{\}\) \{\n\s*\/\/[^\n]*\n\s*if \(!quiet && id === state\.chatId[^\n]*return true; \}/);
    assert.match(appJs, /aiAsk\(again, \{ retry: true, said \}\)/);
    assert.match(mJs, /send\(text, \{ retry: true, said: own \}\)/);
    assert.match(appJs, /const lastChatKey = \(\) => 'lastChat:' \+ \(state\.vaultPath/);
    assert.ok(!/'lastChat'/.test(appJs), 'never one key for every folder of notes');
    assert.match(appJs, /setRightTab\('ai'\);\n\s*closeChats\(\);/, '« Interroge-moi » closes the list');
    assert.match(appJs, /aiState\.ctrl = new AbortController\(\);\n[^\n]*\n\s*if \(aiState\.mode === 'chat'\) rememberChat\(\);/);
    assert.match(mJs, /state\.ctrl = new AbortController\(\);\n\s*remember\(\);/);
    console.log('chats: OK');
  } catch (err) { console.error(err); process.exitCode = 1; }
  srv.close(); srv.server.closeAllConnections?.();
  fakeApi.close(); fakeApi.closeAllConnections?.();
  process.exit(process.exitCode || 0);
})();
