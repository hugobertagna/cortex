// A fake Anthropic API that plays a script: each question takes the next list of steps. A step is a text (the end of
// the answer) or tool calls ([{ name, input }], input may be a function of the tool answers received so far).
//   const M = await model(); M.env(); M.script([[{ name: 'prepare_action', input }], 'Voilà.']); M.requests, M.results()
'use strict';
const http = require('http');
async function model() {
  const requests = []; let steps = []; let n = 0;
  const answers = () => requests.flatMap((r) => { const l = r.messages[r.messages.length - 1]; return l.role === 'user' && Array.isArray(l.content) ? l.content.filter((b) => b.type === 'tool_result') : []; });
  const server = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
      requests.push(JSON.parse(body));
      const step = steps.shift() ?? 'Fini.';
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      ev('message_start', { message: { id: 'msg_' + ++n, type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } });
      const blocks = typeof step === 'string' ? [{ text: step }] : step;
      blocks.forEach((b, i) => {
        if (b.text !== undefined) {
          ev('content_block_start', { index: i, content_block: { type: 'text', text: '' } });
          for (const w of b.text.match(/\S+\s*/g) || []) ev('content_block_delta', { index: i, delta: { type: 'text_delta', text: w } });
        } else {
          ev('content_block_start', { index: i, content_block: { type: 'tool_use', id: `tu_${n}_${i}`, name: b.name, input: {} } });
          ev('content_block_delta', { index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(typeof b.input === 'function' ? b.input(answers()) : b.input) } });
        }
        ev('content_block_stop', { index: i });
      });
      ev('message_delta', { delta: { stop_reason: typeof step === 'string' ? 'end_turn' : 'tool_use' }, usage: { output_tokens: 1 } });
      ev('message_stop', {});
      res.end();
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    requests, answers, script(s) { steps = [...s]; requests.length = 0; },
    env() { process.env.ANTHROPIC_API_KEY = 'faux'; process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${server.address().port}`; },
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }),
  };
}
module.exports = { model };
