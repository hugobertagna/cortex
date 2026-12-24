// A fake Anthropic API for the real Claude Code (ANTHROPIC_BASE_URL): it answers each question with the next of
// `answers` (a list of content blocks, or a text), and keeps what the model would have read in `asked`.
'use strict';
const http = require('http');

function anthropic() {
  const asked = [];
  let answers = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (!req.url.startsWith('/v1/messages') || req.url.includes('count_tokens')) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"input_tokens":10}'); }
      const j = JSON.parse(body);
      asked.push(j);
      const next = answers.length ? answers.shift() : 'ok';
      const content = typeof next === 'string' ? [{ type: 'text', text: next }] : next;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const w = (type, d) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
      w('message_start', { message: { id: 'msg_' + asked.length, type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } });
      content.forEach((c, index) => {
        const text = c.type === 'text';
        w('content_block_start', { index, content_block: text ? { type: 'text', text: '' } : { type: 'tool_use', id: c.id, name: c.name, input: {} } });
        w('content_block_delta', { index, delta: text ? { type: 'text_delta', text: c.text } : { type: 'input_json_delta', partial_json: JSON.stringify(c.input) } });
        w('content_block_stop', { index });
      });
      w('message_delta', { delta: { stop_reason: content.some((c) => c.type === 'tool_use') ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } });
      w('message_stop', {});
      res.end();
    });
  });
  return {
    asked,
    answer: (...list) => { answers = list; },
    // all the model reads: the instructions, the messages, the tools (never the call's metadata, which it does not see)
    read: () => JSON.stringify(asked.map(({ system, messages, tools }) => ({ system, messages, tools }))),
    listen: () => new Promise((ok) => { srv.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${srv.address().port}`)); }),
    close: () => srv.close(),
  };
}
module.exports = { anthropic };
