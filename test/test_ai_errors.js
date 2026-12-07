// Claude Code's errors, put in plain French: sign-in needed, CLI too old for the model.
const assert = require('assert');
const [repo] = require('./env').args;
const { friendlyError } = require(repo + '/lib/ai-claude');

const old = friendlyError('API Error: 400 {"type":"error","error":{"message":"Claude Code 2.1.259 does not support this model"}}');
assert.strictEqual(old.code, 'update');
assert.match(old.message, /trop ancienne/);
assert.match(old.message, /Mettre à jour Claude Code/);
assert.strictEqual(friendlyError('Your Claude Code version is out of date, please update').code, 'update');

const login = friendlyError('Invalid API key · Please run /login');
assert.strictEqual(login.code, 'login');
assert.match(login.message, /Connexion Claude requise/);
assert.strictEqual(friendlyError('OAuth token has expired').code, 'login');

const other = friendlyError('x'.repeat(1000));
assert.strictEqual(other.code, undefined);
assert.strictEqual(other.message.length, 400);
assert.strictEqual(other.retry, undefined);
assert.strictEqual(friendlyError('').message, 'Erreur Claude');

// what Claude Code says when Anthropic or the network fails: in French, with « Réessayer » when it may work
const busy = friendlyError('API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}');
assert.deepStrictEqual([busy.code, busy.retry], ['overloaded', true]);
assert.match(busy.message, /surchargé/);
assert.deepStrictEqual([friendlyError('API Error: Connection error.').code, friendlyError('API Error: Connection error.').retry], ['network', true]);
const limit = friendlyError("You've hit your limit · resets 3pm (Europe/Paris)");
assert.deepStrictEqual([limit.code, limit.retry], ['limit', undefined]);
assert.match(limit.message, /Limite d'utilisation de ton compte Claude atteinte : elle revient à 15 h\./);
assert.strictEqual(friendlyError('error_max_turns').code, 'max-turns');
assert.strictEqual(friendlyError('error_during_execution').retry, true);
assert.strictEqual(friendlyError('Prompt is too long').code, 'toolong');
// a 429 of a page read by a tool is not the Claude account's limit: only Claude Code's own words are
assert.strictEqual(friendlyError('Request failed with status code 404').code, undefined);
// a file of Claude Code's own is not one of the user's: « utilisé par Word » would mislead
const own = friendlyError("Error: EBUSY: resource busy or locked, open 'C:\\Users\\x\\.cortex\\data\\claude\\.claude.json'");
assert.deepStrictEqual([own.code, own.retry], [undefined, undefined]);
assert.match(own.message, /EBUSY/);

// API key engine: Anthropic fails after a task was added. « Réessayer » would add it twice: not offered, and said.
// Fake API: never the real one.
const http = require('http');
const { WROTE } = require(repo + '/public/errors.js');
const sse = (res, events) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); for (const [t, d] of events) res.write(`event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`); res.end(); };
const msg = { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } };
let calls = 0;
let addTool = true;
const srv = http.createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    calls++;
    if (addTool && calls === 1) {
      return sse(res, [['message_start', { message: msg }], ['content_block_start', { index: 0, content_block: { type: 'tool_use', id: 't1', name: 'add_task', input: {} } }],
        ['content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: '{"text":"DM de maths"}' } }], ['content_block_stop', { index: 0 }],
        ['message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 1 } }], ['message_stop', {}]]);
    }
    res.writeHead(529, { 'content-type': 'application/json', 'retry-after-ms': '1' });
    res.end(JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }));
  });
});
srv.listen(0, '127.0.0.1', async () => {
  try {
    process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${srv.address().port}`;
    process.env.ANTHROPIC_API_KEY = 'test-not-a-real-key';
    const ai = require(repo + '/lib/ai');
    const added = [];
    const vault = { notes: new Map(), items: new Map(), assistantTasks: { add: (t) => { added.push(t.text); return { note: 'Tâches', line: 1, text: t.text }; } } };
    let events = [];
    await ai.ask({ vault, chatId: 'w1', text: 'Note DM de maths', emit: (e) => events.push(e) });
    assert.deepStrictEqual(added, ['DM de maths']);
    assert.strictEqual(events.find((e) => e.type === 'tool').write, true, 'the page knows a tool wrote');
    let err = events.find((e) => e.type === 'error');
    assert.strictEqual(err.retry, undefined, 'no « Réessayer » after a task was added');
    assert.ok(err.message.startsWith('Claude est surchargé') && err.message.endsWith(WROTE), err.message);
    // nothing written: « Réessayer »
    addTool = false; events = [];
    await ai.ask({ vault, chatId: 'w2', text: 'Bonjour', emit: (e) => events.push(e) });
    err = events.find((e) => e.type === 'error');
    assert.deepStrictEqual([err.code, err.retry], ['overloaded', true]);
    console.log('ai errors: OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  srv.close();
});
