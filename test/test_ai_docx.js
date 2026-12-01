// The assistant edits the Word document opened in its chat (and only that one): API engine, account engine config, MCP server.
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { spawn } = require('child_process');
const [repo, scratch] = require('./env').args;
const { Vault } = require(repo + '/lib/vault');

const orig = fs.readFileSync(path.join(__dirname, 'fixtures', 'docs', 'Contrat.docx'));
const until = async (fn, what) => { for (let i = 0; i < 400; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('délai dépassé : ' + what); };
const OPS = { id: 'Contrat.docx', operations: [{ op: 'replace_text', ref: 'word/document.xml#8', find: 'Lyon', replace: 'Lille' }] };

const requests = [];
const sse = (res, events) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const [type, data] of events) res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  res.end();
};
const msg = { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } };
const toolTurn = (res, name, input) => sse(res, [
  ['message_start', { message: msg }],
  ['content_block_start', { index: 0, content_block: { type: 'tool_use', id: 'toolu_d', name, input: {} } }],
  ['content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) } }],
  ['content_block_stop', { index: 0 }],
  ['message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 5 } }],
  ['message_stop', {}],
]);
const endTurn = (res) => sse(res, [
  ['message_start', { message: msg }],
  ['content_block_start', { index: 0, content_block: { type: 'text', text: '' } }],
  ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Fait.' } }],
  ['content_block_stop', { index: 0 }],
  ['message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } }],
  ['message_stop', {}],
]);
let nextTool = null; // [name, input] answered on odd requests
const srv = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    requests.push(JSON.parse(b));
    if (requests.length % 2 === 1) toolTurn(res, ...nextTool); else endTurn(res);
  });
});

const text = (f) => require(repo + '/lib/docx-edit').docxOutline(fs.readFileSync(f)).paragraphs.map((p) => p.text).join('\n');

srv.listen(0, '127.0.0.1', async () => {
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${srv.address().port}`;
  process.env.ANTHROPIC_API_KEY = 'test-not-a-real-key';
  const ai = require(repo + '/lib/ai');
  const aiClaude = require(repo + '/lib/ai-claude');
  const office = require(repo + '/lib/office');
  const root = fs.mkdtempSync(path.join(scratch, 'aidocx-'));
  const file = path.join(root, 'Contrat.docx');
  fs.writeFileSync(file, orig);
  const vault = new Vault(root).scan();
  await until(() => { const n = vault.notes.get('Contrat.docx'); return n && n.textStatus !== 'pending'; }, 'Contrat.docx');
  office.grant('d1', 'Contrat.docx');
  try {
    // allowed edit
    nextTool = ['docx_edit', OPS];
    const events = [];
    await ai.ask({ vault, chatId: 'd1', text: 'Mets Lille', emit: (e) => events.push(e) });
    const tools = requests[0].tools.map((t) => t.name);
    assert.ok(tools.includes('docx_outline') && tools.includes('docx_edit'));
    assert.match(requests[0].system, /docx_edit/);
    const res = requests[1].messages.at(-1).content[0];
    assert.ok(!res.is_error, res.content);
    assert.ok(text(file).includes('Lille') && !text(file).includes('Lyon'));
    assert.ok(vault.history.list('Contrat.docx').some((v) => v.reason === 'ai'), 'one ai version');
    assert.ok(events.some((e) => e.type === 'tool' && e.label === 'Modifie Contrat.docx (1 changements)'), JSON.stringify(events));

    // outline of the granted document
    requests.length = 0; events.length = 0;
    nextTool = ['docx_outline', { id: 'Contrat.docx' }];
    await ai.ask({ vault, chatId: 'd1', text: 'Structure ?', emit: (e) => events.push(e) });
    const out = requests[1].messages.at(-1).content[0];
    assert.ok(!out.is_error && /Lille/.test(out.content), out.content);
    assert.ok(events.some((e) => e.type === 'tool' && e.label === 'Lit la structure de Contrat.docx'));

    // another chat has no right, neither to edit nor to read the outline
    for (const [name, input] of [['docx_edit', { ...OPS, operations: [{ op: 'replace_text', ref: 'word/document.xml#8', find: 'Lille', replace: 'Nice' }] }], ['docx_outline', { id: 'Contrat.docx' }]]) {
      requests.length = 0;
      const before = fs.readFileSync(file);
      nextTool = [name, input];
      await ai.ask({ vault, chatId: 'd2', text: 'Mets Nice', emit: () => {} });
      assert.strictEqual(requests[1].messages.at(-1).content[0].is_error, true, name);
      assert.ok(fs.readFileSync(file).equals(before), 'file untouched');
    }

    // account engine: one MCP config per chat, with the chat id for the server
    const cfgPath = aiClaude.mcpConfig(root, 'd1');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.strictEqual(cfg.mcpServers.cortex.env.CORTEX_CHAT_ID, 'd1');
    const cfg2 = aiClaude.mcpConfig(root, 'd2');
    assert.notStrictEqual(cfg2, cfgPath);
    assert.ok(!path.basename(cfgPath).includes('d1'), 'no raw chat id in the file name');
    assert.ok(aiClaude.READ_TOOLS.includes('docx_outline') && aiClaude.READ_TOOLS.includes('docx_edit'));
    assert.match(aiClaude.SYSTEM, /docx_edit/);
    assert.strictEqual(aiClaude.describe('mcp__cortex__docx_edit', OPS).label, 'Modifie Contrat.docx (1 changements)');

    // mcp.js forwards the chat id to the app
    const seen = [];
    const api = http.createServer((req, res) => {
      let bd = ''; req.on('data', (c) => (bd += c)); req.on('end', () => {
        seen.push({ url: req.url, method: req.method, x: req.headers['x-cortex'], body: bd ? JSON.parse(bd) : null });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(req.method === 'GET' ? { paragraphs: [] } : { ok: true, id: 'Contrat.docx', changed: 1 }));
      });
    });
    await new Promise((r) => api.listen(0, '127.0.0.1', r));
    const child = spawn(process.execPath, [path.join(repo, 'mcp.js'), '--vault', root], { env: { ...process.env, CORTEX_API_URL: `http://127.0.0.1:${api.address().port}`, CORTEX_CHAT_ID: 'd1' }, stdio: ['pipe', 'pipe', 'ignore'] });
    let buf = '';
    child.stdout.on('data', (d) => { buf += d; });
    const call = (id, name, args) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'tools/list' }) + '\n');
    call(1, 'docx_edit', OPS);
    call(2, 'docx_outline', { id: 'Contrat.docx' });
    await until(() => buf.split('\n').filter(Boolean).length >= 3, 'mcp replies');
    child.kill(); api.close();
    const replies = buf.split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const names = replies.find((r) => r.id === 0).result.tools.map((t) => t.name);
    assert.ok(names.includes('docx_outline') && names.includes('docx_edit'));
    const post = seen.find((s) => s.method === 'POST');
    assert.strictEqual(post.url, '/api/office/edit');
    assert.strictEqual(post.x, '1');
    assert.strictEqual(post.body.chatId, 'd1');
    assert.strictEqual(post.body.id, 'Contrat.docx');
    assert.deepStrictEqual(post.body.ops, OPS.operations);
    const get = seen.find((s) => s.method === 'GET');
    assert.ok(/^\/api\/office\/outline\?/.test(get.url) && /chatId=d1/.test(get.url));
    console.log('assistant + docx OK');
  } finally { srv.close(); }
});
