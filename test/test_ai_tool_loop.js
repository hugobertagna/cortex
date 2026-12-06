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
const srv = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const body = JSON.parse(b);
    requests.push(body);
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
  console.log('assistant tool loop OK:', events.map((e) => e.type + (e.label ? `(${e.label})` : '')).join(' → '));
  srv.close();
});
