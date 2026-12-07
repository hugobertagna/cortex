// The assistant edits the Word, Excel or PowerPoint file opened in its chat (and only that one): API engine, account engine config, MCP server.
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { spawn } = require('child_process');
const [repo, scratch] = require('./env').args;
const { Vault } = require(repo + '/lib/vault');

const orig = fs.readFileSync(path.join(__dirname, 'fixtures', 'docs', 'Contrat.docx'));
const until = async (fn, what) => { for (let i = 0; i < 400; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('délai dépassé : ' + what); };
const ventes = fs.readFileSync(path.join(__dirname, 'fixtures', 'docs', 'Ventes.xlsx'));
const deck = fs.readFileSync(path.join(__dirname, 'fixtures', 'docs', 'Deck.pptx'));
const SIX = ['docx_outline', 'docx_edit', 'xlsx_outline', 'xlsx_edit', 'pptx_outline', 'pptx_edit'];
const RULE = "Tu ne peux pas modifier les notes : propose le texte et l'utilisateur le collera. Seule exception : le fichier Word, Excel ou PowerPoint ouvert dans Cortex, que tu modifies quand l'utilisateur le demande, avec docx_outline/xlsx_outline/pptx_outline puis docx_edit/xlsx_edit/pptx_edit. Ne modifie jamais un autre fichier. Après une modification, résume en une ligne ce que tu as changé.";
// the Claude account's assistant prepares a new note on a card (prepare_action, type "note"): no copy and paste
const RULE_CLAUDE = RULE.replace("Tu ne peux pas modifier les notes : propose le texte et l'utilisateur le collera.", "Tu ne peux pas modifier les notes. Une nouvelle note qu'il te demande (une liste, un résumé, un plan) se prépare sur une carte (prepare_action, type \"note\") : il la relit et l'enregistre d'un clic, sans copier-coller.");
const XOPS = { id: 'Ventes.xlsx', operations: [{ op: 'set_cells', sheet: 'Résumé', ref: 'A3', values: [['Vérifié par Claude']] }] };
const POPS = { id: 'Deck.pptx', operations: [{ op: 'replace_text', ref: 'slide1:2:0', find: '2026', replace: '2027' }, { op: 'set_notes', slide: 'slide1', text: 'Merci' }] };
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
  const xFile = path.join(root, 'Ventes.xlsx'), pFile = path.join(root, 'Deck.pptx');
  fs.writeFileSync(xFile, ventes);
  fs.writeFileSync(pFile, deck);
  const vault = new Vault(root).scan();
  for (const id of ['Contrat.docx', 'Ventes.xlsx', 'Deck.pptx']) await until(() => { const n = vault.notes.get(id); return n && n.textStatus !== 'pending'; }, id);
  office.grant('d1', 'Contrat.docx');
  try {
    // allowed edit
    nextTool = ['docx_edit', OPS];
    const events = [];
    await ai.ask({ vault, chatId: 'd1', text: 'Mets Lille', emit: (e) => events.push(e) });
    const tools = requests[0].tools.map((t) => t.name);
    assert.deepStrictEqual(SIX.filter((t) => tools.includes(t)), SIX, 'the six tools');
    assert.match(requests[0].system, /docx_edit/);
    assert.match(requests[0].system, /xlsx_edit/);
    assert.ok(requests[0].system.includes(RULE), 'the exact rule');
    const res = requests[1].messages.at(-1).content[0];
    assert.ok(!res.is_error, res.content);
    assert.ok(text(file).includes('Lille') && !text(file).includes('Lyon'));
    assert.ok(vault.history.list('Contrat.docx').some((v) => v.reason === 'ai'), 'one ai version');
    assert.ok(events.some((e) => e.type === 'tool' && e.label === 'Modifie Contrat.docx (1 changement)'), JSON.stringify(events));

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

    // Excel: the workbook granted to its chat is edited
    office.grant('x1', 'Ventes.xlsx');
    requests.length = 0; events.length = 0;
    nextTool = ['xlsx_edit', XOPS];
    await ai.ask({ vault, chatId: 'x1', text: 'Note-le', emit: (e) => events.push(e) });
    let tr = requests[1].messages.at(-1).content[0];
    assert.ok(!tr.is_error, tr.content);
    assert.ok(require(repo + '/lib/docs').extractDoc(xFile).text.includes('Vérifié par Claude'), 'the file is modified');
    assert.ok(vault.history.list('Ventes.xlsx').some((v) => v.reason === 'ai'));
    assert.ok(events.some((e) => e.type === 'tool' && e.label === 'Modifie Ventes.xlsx (1 changement)'), JSON.stringify(events));
    // its outline, with sheet and range
    requests.length = 0; events.length = 0;
    nextTool = ['xlsx_outline', { id: 'Ventes.xlsx', sheet: 'Résumé', range: 'A3' }];
    await ai.ask({ vault, chatId: 'x1', text: 'Structure ?', emit: (e) => events.push(e) });
    tr = requests[1].messages.at(-1).content[0];
    assert.ok(!tr.is_error, tr.content);
    const xo = JSON.parse(tr.content);
    assert.deepStrictEqual(xo.sheets.find((s) => s.name === 'Résumé').cells.map((c) => c.value), ['Vérifié par Claude']);
    assert.ok(events.some((e) => e.type === 'tool' && e.label === 'Lit la structure de Ventes.xlsx'));
    // an empty sheet or range is the same as none (as in mcp.js and the server route)
    requests.length = 0;
    nextTool = ['xlsx_outline', { id: 'Ventes.xlsx', sheet: '', range: '' }];
    await ai.ask({ vault, chatId: 'x1', text: 'Structure ?', emit: () => {} });
    tr = requests[1].messages.at(-1).content[0];
    assert.ok(!tr.is_error, tr.content);
    assert.deepStrictEqual(JSON.parse(tr.content).sheets.map((s) => s.name), ['Ventes 2026', 'Résumé'], 'every sheet');
    // the tool of another format is refused, even on the granted file
    requests.length = 0;
    nextTool = ['pptx_edit', { ...POPS, id: 'Ventes.xlsx' }];
    await ai.ask({ vault, chatId: 'x1', text: 'x', emit: () => {} });
    tr = requests[1].messages.at(-1).content[0];
    assert.strictEqual(tr.is_error, true);
    assert.match(tr.content, /xlsx_edit/);
    // PowerPoint from another conversation: refused, file untouched
    office.grant('p1', 'Deck.pptx');
    for (const [name, input] of [['pptx_edit', POPS], ['pptx_outline', { id: 'Deck.pptx' }]]) {
      requests.length = 0;
      nextTool = [name, input];
      await ai.ask({ vault, chatId: 'x1', text: 'Change le titre', emit: () => {} });
      assert.strictEqual(requests[1].messages.at(-1).content[0].is_error, true, name);
      assert.ok(fs.readFileSync(pFile).equals(deck), 'deck untouched');
    }
    // and from its own conversation: done
    requests.length = 0; events.length = 0;
    nextTool = ['pptx_edit', POPS];
    await ai.ask({ vault, chatId: 'p1', text: 'Change le titre', emit: (e) => events.push(e) });
    tr = requests[1].messages.at(-1).content[0];
    assert.ok(!tr.is_error, tr.content);
    assert.strictEqual(require(repo + '/lib/pptx-edit').pptxOutline(fs.readFileSync(pFile)).slides[0].notes, 'Merci');
    assert.ok(events.some((e) => e.type === 'tool' && e.label === 'Modifie Deck.pptx (2 changements)'), JSON.stringify(events));

    // account engine: one MCP config per chat, with the chat id for the server
    const cfgPath = aiClaude.mcpConfig(root, 'd1');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.strictEqual(cfg.mcpServers.cortex.env.CORTEX_CHAT_ID, 'd1');
    const cfg2 = aiClaude.mcpConfig(root, 'd2');
    assert.notStrictEqual(cfg2, cfgPath);
    assert.ok(!path.basename(cfgPath).includes('d1'), 'no raw chat id in the file name');
    assert.deepStrictEqual(SIX.filter((t) => aiClaude.READ_TOOLS.includes(t)), SIX);
    assert.match(aiClaude.SYSTEM, /docx_edit/);
    assert.ok(aiClaude.SYSTEM.includes(RULE_CLAUDE), 'the exact rule');
    assert.strictEqual(aiClaude.describe('mcp__cortex__docx_edit', OPS).label, 'Modifie Contrat.docx (1 changement)');
    assert.strictEqual(aiClaude.describe('mcp__cortex__pptx_edit', POPS).label, 'Modifie Deck.pptx (2 changements)');
    assert.strictEqual(aiClaude.describe('mcp__cortex__xlsx_outline', { id: 'Dossier/Ventes.xlsx' }).label, 'Lit la structure de Ventes.xlsx');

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
    call(3, 'xlsx_outline', { id: 'Ventes.xlsx', sheet: 'Résumé', range: 'A1:B2' });
    call(4, 'pptx_edit', POPS);
    call(5, 'xlsx_edit', { ...XOPS, id: 'Contrat.docx' });
    await until(() => buf.split('\n').filter(Boolean).length >= 6, 'mcp replies');
    child.kill(); api.close();
    const replies = buf.split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const names = replies.find((r) => r.id === 0).result.tools.map((t) => t.name);
    assert.deepStrictEqual(SIX.filter((t) => names.includes(t)), SIX);
    const post = seen.find((s) => s.method === 'POST');
    assert.strictEqual(post.url, '/api/office/edit');
    assert.strictEqual(post.x, '1');
    assert.strictEqual(post.body.chatId, 'd1');
    assert.strictEqual(post.body.id, 'Contrat.docx');
    assert.deepStrictEqual(post.body.ops, OPS.operations);
    const get = seen.find((s) => s.method === 'GET');
    assert.ok(/^\/api\/office\/outline\?/.test(get.url) && /chatId=d1/.test(get.url));
    const xget = new URL('http://x' + seen.filter((s) => s.method === 'GET')[1].url);
    assert.strictEqual(xget.pathname, '/api/office/outline');
    assert.deepStrictEqual([xget.searchParams.get('id'), xget.searchParams.get('chatId'), xget.searchParams.get('sheet'), xget.searchParams.get('range')], ['Ventes.xlsx', 'd1', 'Résumé', 'A1:B2']);
    const ppost = seen.filter((s) => s.method === 'POST')[1];
    assert.strictEqual(ppost.url, '/api/office/edit');
    assert.deepStrictEqual(ppost.body, { chatId: 'd1', id: 'Deck.pptx', ops: POPS.operations });
    assert.strictEqual(seen.length, 4, 'a tool of another format never reaches the app');
    assert.strictEqual(replies.find((r) => r.id === 5).result.isError, true);
    console.log('assistant + office OK');
  } finally { srv.close(); }
});
