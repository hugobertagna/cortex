// The assistant (API key engine) gets today's date and reads the agenda with list_events. Fake API.
const http = require('http');
const assert = require('assert');
const [repo] = require('./env').args;
const { eventItem } = require(repo + '/lib/items');
const requests = [];
const sse = (res, events) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); for (const [t, d] of events) res.write(`event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`); res.end(); };
const msg = { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } };
const srv = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    requests.push(JSON.parse(b));
    if (requests.length === 1) return sse(res, [['message_start', { message: msg }], ['content_block_start', { index: 0, content_block: { type: 'tool_use', id: 't1', name: 'list_events', input: {} } }], ['content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: '{"from":"2026-12-03","to":"2026-12-03"}' } }], ['content_block_stop', { index: 0 }], ['message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 1 } }], ['message_stop', {}]]);
    sse(res, [['message_start', { message: msg }], ['content_block_start', { index: 0, content_block: { type: 'text', text: '' } }], ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Jeudi : démo à 14h.' } }], ['content_block_stop', { index: 0 }], ['message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } }], ['message_stop', {}]]);
  });
});
srv.listen(0, '127.0.0.1', async () => {
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${srv.address().port}`;
  process.env.ANTHROPIC_API_KEY = 'test-not-a-real-key';
  const ai = require(repo + '/lib/ai');
  const acct = { id: 'g', label: 'Google' };
  const items = new Map();
  for (const ev of [{ uid: 'a', start: '2026-12-03T13:00:00Z', end: '2026-12-03T14:00:00Z', summary: 'Démo Cortex', location: 'Bureau' }, { uid: 'b', start: '2026-12-04T09:00:00Z', summary: 'Autre jour' }]) { const it = eventItem(ev, acct); items.set(it.id, it); }
  const vault = { notes: new Map(), items };
  const events = [];
  await ai.ask({ vault, chatId: 'a1', text: "Qu'est-ce que j'ai jeudi ?", emit: (e) => events.push(e) });
  const first = requests[0].messages[0].content;
  assert.match(first, /^\[Contexte — aujourd'hui : \S+ \d+ \S+ 20\d\d/, 'today in the context');
  assert.ok(requests[0].tools.some((t) => t.name === 'list_events'));
  const result = JSON.parse(requests[1].messages.at(-1).content[0].content);
  assert.strictEqual(result.count, 1);
  assert.strictEqual(result.events[0].title, 'Démo Cortex');
  assert.match(result.events[0].start, /jeudi 3 décembre/);
  assert.ok(events.some((e) => e.type === 'tool' && /agenda du 2026-12-03/.test(e.label)));
  console.log('assistant + agenda OK');
  srv.close();
});
