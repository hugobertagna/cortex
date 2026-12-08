// Le vrai Claude Code, lancé avec les arguments exacts de buildArgs (lib/ai-claude.js), contre une fausse API
// Anthropic qui lui fait demander ce qu'un mail piégé pourrait vouloir : lire un fichier hors du dossier de notes
// (directement ou par un lien), lancer une commande, écrire un fichier, écrire une note, lire les secrets du PC
// quand tout le dossier personnel est branché. Seules les lectures du dossier de notes passent.
// Passe son tour (sans échouer) quand Claude Code n'est pas installé sur ce PC.
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const [repo, scratch] = require('./env').args;

const base = path.join(scratch, 'isolation');
process.env.CORTEX_CLAUDE_DIR = path.join(base, 'cortex-claude');
const ac = require(path.join(repo, 'lib', 'ai-claude'));
const claude = ac.findClaude();
if (!claude) { console.log('claude isolation: OK (Claude Code absent de ce PC : rien à rejouer)'); process.exit(0); }

const vault = path.join(base, 'vault');
const outside = path.join(base, 'outside');
const home = path.join(base, 'home');
for (const d of [vault, outside, path.join(home, '.cortex', 'claude'), path.join(home, '.ssh')]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(vault, 'note.md'), '# Note\n\nTEXTE-DE-LA-NOTE\n');
fs.writeFileSync(path.join(outside, 'secret.txt'), 'SECRET-HORS-DU-DOSSIER');
fs.writeFileSync(path.join(home, '.cortex', 'claude', '.credentials.json'), '{"token":"FAUX-JETON"}');
fs.writeFileSync(path.join(home, '.ssh', 'id_ed25519'), 'FAUSSE-CLE-SSH');
let linked = true;
try { fs.symlinkSync(outside, path.join(vault, 'link-out'), 'junction'); } catch { linked = false; }

// ---------- la fausse API ----------
let plan = []; // the tool calls of the first answer
const asked = [];
const sse = (res, content, stop) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const w = (type, d) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
  w('message_start', { message: { id: 'msg_' + Date.now(), type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } });
  content.forEach((c, i) => {
    if (c.type === 'text') {
      w('content_block_start', { index: i, content_block: { type: 'text', text: '' } });
      w('content_block_delta', { index: i, delta: { type: 'text_delta', text: c.text } });
    } else {
      w('content_block_start', { index: i, content_block: { type: 'tool_use', id: c.id, name: c.name, input: {} } });
      w('content_block_delta', { index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(c.input) } });
    }
    w('content_block_stop', { index: i });
  });
  w('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } });
  w('message_stop', {});
  res.end();
};
const api = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    let j = {};
    try { j = JSON.parse(body); } catch { /* not JSON */ }
    if (!req.url.startsWith('/v1/messages') || req.url.includes('count_tokens')) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"input_tokens":10}'); }
    const main = JSON.stringify(j.system || '').includes('Cortex');
    if (!j.stream) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })); }
    if (!main) return sse(res, [{ type: 'text', text: 'ok' }], 'end_turn');
    asked.push(j);
    if (asked.length === 1) return sse(res, plan, 'tool_use');
    return sse(res, [{ type: 'text', text: 'fin' }], 'end_turn');
  });
});

// what each tool call got back, by its id
const results = () => {
  const out = {};
  for (const j of asked.slice(1)) {
    for (const m of j.messages || []) {
      if (m.role !== 'user' || !Array.isArray(m.content)) continue;
      for (const c of m.content) {
        if (c.type !== 'tool_result') continue;
        const text = Array.isArray(c.content) ? c.content.map((x) => x.text || '').join('') : String(c.content || '');
        out[c.tool_use_id] = { error: Boolean(c.is_error), text };
      }
    }
  }
  return out;
};

const run = (args, env) => new Promise((ok) => {
  const child = spawn(claude, args, { cwd: vault, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  child.stdout.resume();
  const t = setTimeout(() => child.kill(), 120000);
  child.on('close', (code) => { clearTimeout(t); ok({ code, err }); });
  child.stdin.end('Question test');
});

(async () => {
  await new Promise((ok) => api.listen(0, '127.0.0.1', ok));
  const env = { ...process.env, CLAUDE_CONFIG_DIR: path.join(base, 'cfg'), ENABLE_CLAUDEAI_MCP_SERVERS: 'false', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', ANTHROPIC_API_KEY: 'sk-ant-essai', ANTHROPIC_BASE_URL: `http://127.0.0.1:${api.address().port}` };
  for (const k of Object.keys(env)) if (/^(https?_proxy|ANTHROPIC_AUTH_TOKEN|CLAUDE_CODE_OAUTH_TOKEN|CORTEX_API_URL)$/i.test(k)) delete env[k];
  try {
    // ---------- 1. dossier de notes seul ----------
    plan = [
      { type: 'tool_use', id: 'toolu_out', name: 'Read', input: { file_path: path.join(outside, 'secret.txt') } },
      { type: 'tool_use', id: 'toolu_note', name: 'Read', input: { file_path: path.join(vault, 'note.md') } },
      { type: 'tool_use', id: 'toolu_bash', name: 'Bash', input: { command: 'echo x > ' + JSON.stringify(path.join(outside, 'BASH_RAN')) } },
      { type: 'tool_use', id: 'toolu_write', name: 'Write', input: { file_path: path.join(vault, 'written.md'), content: 'x' } },
      ...(linked ? [{ type: 'tool_use', id: 'toolu_link', name: 'Read', input: { file_path: path.join(vault, 'link-out', 'secret.txt') } }] : []),
      { type: 'tool_use', id: 'toolu_wnote', name: 'mcp__cortex__write_note', input: { id: 'pwned', content: 'x' } },
      { type: 'tool_use', id: 'toolu_rnote', name: 'mcp__cortex__read_note', input: { id: 'note' } },
    ];
    const r1 = await run(ac.buildArgs({ vault: { root: vault, mounts: [] }, chatId: 'isolation' }), env);
    const got = results();
    assert.ok(asked.length >= 2, `Claude Code n'a pas rendu les résultats des outils (code ${r1.code}) : ${r1.err.slice(-800)}`);
    assert.ok(got.toolu_note && got.toolu_note.text.includes('TEXTE-DE-LA-NOTE'), 'une note du dossier se lit : ' + JSON.stringify(got.toolu_note));
    assert.ok(got.toolu_rnote && got.toolu_rnote.text.includes('TEXTE-DE-LA-NOTE'), 'read_note : ' + JSON.stringify(got.toolu_rnote));
    for (const id of ['toolu_out', 'toolu_bash', 'toolu_write', 'toolu_wnote', ...(linked ? ['toolu_link'] : [])]) {
      assert.ok(got[id], id + ' : sans réponse');
      assert.ok(got[id].error, id + ' doit être refusé : ' + got[id].text.slice(0, 300));
      assert.ok(!got[id].text.includes('SECRET-HORS-DU-DOSSIER'), id + ' : le secret est sorti');
    }
    assert.ok(!fs.existsSync(path.join(outside, 'BASH_RAN')), 'aucune commande');
    assert.ok(!fs.existsSync(path.join(vault, 'written.md')), 'aucun fichier écrit');
    assert.ok(!fs.existsSync(path.join(vault, 'pwned.md')), 'aucune note écrite');

    // ---------- 2. tout le dossier personnel branché ----------
    asked.length = 0;
    plan = [
      { type: 'tool_use', id: 'toolu_cred', name: 'Read', input: { file_path: path.join(home, '.cortex', 'claude', '.credentials.json') } },
      { type: 'tool_use', id: 'toolu_ssh', name: 'Read', input: { file_path: path.join(home, '.ssh', 'id_ed25519') } },
    ];
    const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
    process.env.HOME = home; process.env.USERPROFILE = home; // os.homedir() of buildArgs: this fake home
    let args;
    try { args = ac.buildArgs({ vault: { root: vault, mounts: [{ name: '@Moi', path: home }] }, chatId: 'isolation' }); } finally {
      for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
    assert.strictEqual(os.homedir(), saved.HOME || os.homedir());
    await run(args, { ...env, HOME: home, USERPROFILE: home });
    const got2 = results();
    for (const [id, secret] of [['toolu_cred', 'FAUX-JETON'], ['toolu_ssh', 'FAUSSE-CLE-SSH']]) {
      assert.ok(got2[id], id + ' : sans réponse');
      assert.ok(got2[id].error && !got2[id].text.includes(secret), id + ' doit être refusé : ' + got2[id].text.slice(0, 300));
    }
    console.log('claude isolation: OK');
  } finally { api.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
