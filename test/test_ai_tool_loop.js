// The assistant (API key engine) calls search_by_meaning, gets the result, answers. Fake API, no key.
const http = require('http');
const assert = require('assert');
const [repo] = require('./env').args;
const requests = [];
const sse = (res, events) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const [type, data] of events) res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  res.end();
};
const msg = { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 1 } };
const script = []; // answers of the fake API for the next requests, when a case writes them
const text = (t, stop = 'end_turn') => [
  ['message_start', { message: { ...msg, id: 'msg_t' } }],
  ['content_block_start', { index: 0, content_block: { type: 'text', text: '' } }],
  ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: t } }],
  ['content_block_stop', { index: 0 }],
  ['message_delta', { delta: { stop_reason: stop }, usage: { output_tokens: 8 } }],
  ['message_stop', {}],
];
const tool = (id, stop = 'tool_use', json = '{"query":"restic"}') => [
  ['message_start', { message: { ...msg, id: 'msg_u' } }],
  ['content_block_start', { index: 0, content_block: { type: 'text', text: '' } }],
  ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Je cherche. ' } }],
  ['content_block_stop', { index: 0 }],
  ['content_block_start', { index: 1, content_block: { type: 'tool_use', id, name: 'search_notes', input: {} } }],
  ['content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: json } }],
  ['content_block_stop', { index: 1 }],
  ['message_delta', { delta: { stop_reason: stop }, usage: { output_tokens: 20 } }],
  ['message_stop', {}],
];
// what the API requires of a history: every tool_use answered by the next message, roles alternating
const sound = (messages) => {
  messages.forEach((m, i) => {
    if (i) assert.notStrictEqual(m.role, messages[i - 1].role, 'two messages of the same role in a row');
    if (m.role !== 'assistant' || typeof m.content === 'string') return;
    const asked = m.content.filter((x) => x.type === 'tool_use').map((x) => x.id);
    const next = messages[i + 1];
    const answered = next && Array.isArray(next.content) ? next.content.filter((x) => x.type === 'tool_result').map((x) => x.tool_use_id) : [];
    assert.deepStrictEqual(answered, asked, 'a tool call stays without its result');
  });
};
const srv = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const body = JSON.parse(b);
    requests.push(JSON.parse(b)); // a copy: the engine goes on writing in its own history
    if (script.length) return sse(res, script.shift()(body));
    if (requests.length === 1) {
      sse(res, [
        ['message_start', { message: msg }],
        ['content_block_start', { index: 0, content_block: { type: 'tool_use', id: 'toolu_1', name: 'search_by_meaning', input: {} } }],
        ['content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: '{"query":"où sont mes sauvegardes"}' } }],
        ['content_block_stop', { index: 0 }],
        ['message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 20 } }],
        ['message_stop', {}],
      ]);
    } else {
      sse(res, [
        ['message_start', { message: { ...msg, id: 'msg_2' } }],
        ['content_block_start', { index: 0, content_block: { type: 'text', text: '' } }],
        ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Dans [[Projets/Serveur maison]].' } }],
        ['content_block_stop', { index: 0 }],
        ['message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 8 } }],
        ['message_stop', {}],
      ]);
    }
  });
});
srv.listen(0, '127.0.0.1', async () => {
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${srv.address().port}`;
  process.env.ANTHROPIC_API_KEY = 'test-not-a-real-key';
  const ai = require(repo + '/lib/ai');
  const vault = { notes: new Map(), semantic: { search: async (q, o) => [{ id: 'Projets/Serveur maison', score: 0.8, excerpt: 'restic vers un NAS', q, o }] } };
  const events = [];
  await ai.ask({ vault, chatId: 'c1', text: 'où sont mes sauvegardes ?', emit: (e) => events.push(e), model: 'claude-sonnet-5-5', effort: 'low' });
  const toolResult = requests[1].messages.at(-1).content[0];
  assert.strictEqual(toolResult.type, 'tool_result');
  assert.ok(!toolResult.is_error, toolResult.content);
  assert.match(toolResult.content, /Serveur maison/);
  assert.ok(requests[0].tools.some((t) => t.name === 'search_by_meaning'));
  assert.ok(events.some((e) => e.type === 'tool' && /par le sens/.test(e.label)));
  assert.ok(events.some((e) => e.type === 'text' && /Serveur maison/.test(e.delta)));
  assert.strictEqual(events.at(-1).type, 'done');
  // without the semantic engine the tool reports a clean error to Claude (no crash)
  requests.length = 0;
  await ai.ask({ vault: { notes: new Map() }, chatId: 'c2', text: 'x', emit: () => {}, model: 'claude-opus-5-5' });
  assert.strictEqual(requests[1].messages.at(-1).content[0].is_error, true);
  // switched off by the user: the tool is not offered at all, and the instructions say so
  requests.length = 0;
  await ai.ask({ vault: { notes: new Map(), semantic: { enabled: false, search: async () => { throw new Error('désactivée'); } } }, chatId: 'c3', text: 'x', emit: () => {}, model: 'claude-opus-5-5' });
  assert.ok(!requests[0].tools.some((t) => t.name === 'search_by_meaning'), 'search_by_meaning is not offered when the semantic search is off');
  assert.ok(requests[0].tools.some((t) => t.name === 'search_notes'));
  assert.match(JSON.stringify(requests[0].system), /recherche par le sens est désactivée/);
  // an answer cut by the length limit: its text is kept, the user is told how to get the rest, the next question passes
  const run = async (chatId, q) => { const ev = []; requests.length = 0; await ai.ask({ vault: { notes: new Map() }, chatId, text: q, emit: (e) => ev.push(e), model: 'claude-opus-5-5' }); return ev; };
  script.push(() => text('Début de la réponse', 'max_tokens'));
  let ev = await run('cut1', 'raconte tout');
  assert.ok(ev.some((e) => e.type === 'text' && /Début/.test(e.delta)));
  const cut = ev.find((e) => e.type === 'error');
  assert.strictEqual(cut.code, 'cut');
  assert.match(cut.message, /continue/);
  assert.ok(!cut.retry, 'asking the same thing again would be cut again');
  assert.strictEqual(ev.at(-1).type, 'done');
  script.push((body) => { sound(body.messages); return text('La suite.'); });
  ev = await run('cut1', 'continue');
  assert.strictEqual(requests[0].messages.length, 3, 'question, cut answer, « continue »');
  assert.match(JSON.stringify(requests[0].messages[1]), /Début de la réponse/);
  assert.ok(!ev.some((e) => e.type === 'error'));
  // cut in the middle of a tool call: the call is not kept (it would have no result), the conversation goes on
  script.push(() => tool('toolu_cut', 'max_tokens', '{"query":"res'));
  ev = await run('cut2', 'cherche');
  assert.strictEqual(ev.find((e) => e.type === 'error').code, 'cut');
  assert.ok(!ev.some((e) => e.type === 'tool'), 'a tool call cut halfway is never run');
  assert.strictEqual(requests.length, 1);
  script.push((body) => { sound(body.messages); assert.ok(!/toolu_cut/.test(JSON.stringify(body.messages))); return text('Me revoilà.'); });
  ev = await run('cut2', 'et maintenant ?');
  assert.ok(ev.some((e) => e.type === 'text' && /revoilà/.test(e.delta)));
  // cut before a single word: an answer is still written in the history
  script.push(() => [['message_start', { message: msg }], ['message_delta', { delta: { stop_reason: 'max_tokens' }, usage: { output_tokens: 0 } }], ['message_stop', {}]]);
  ev = await run('cut3', 'x');
  assert.match(ev.find((e) => e.type === 'error').message, /plus court/);
  script.push((body) => { sound(body.messages); return text('ok'); });
  await run('cut3', 'y');
  // a search that never ends: the last turn allowed gets no tool and must answer; nothing is lost for the next question
  let n = 0;
  for (let i = 0; i < ai.MAX_STEPS - 1; i++) script.push((body) => { sound(body.messages); assert.ok(!body.tool_choice); return tool(`toolu_${++n}`); });
  script.push((body) => {
    sound(body.messages);
    assert.deepStrictEqual(body.tool_choice, { type: 'none' }, 'the last turn cannot call a tool');
    assert.match(JSON.stringify(body.messages.at(-1)), /Dernière étape/);
    return text('Voici ce que j\'ai trouvé.');
  });
  ev = await run('long', 'cherche sans fin');
  assert.strictEqual(requests.length, ai.MAX_STEPS);
  assert.ok(ev.some((e) => e.type === 'text' && /ce que j'ai trouvé/.test(e.delta)));
  assert.ok(!ev.some((e) => e.type === 'error'), 'a long search ends on an answer, not on an error');
  script.push((body) => { sound(body.messages); return text('Suite.'); });
  ev = await run('long', 'merci');
  assert.ok(!ev.some((e) => e.type === 'error'));
  assert.strictEqual(script.length, 0);
  console.log('assistant tool loop OK:', events.map((e) => e.type + (e.label ? `(${e.label})` : '')).join(' → '));
  srv.close();
});
