// Le vrai Claude Code derrière le vrai serveur Cortex, contre une fausse API : une question d'argent passe par read_my_money
// (mcp.js), recommencée sans le web s'il était ouvert ; rien n'en reste dans les fichiers de Claude Code ; la question suivante
// retrouve l'échange. Le site d'une banque est refusé par la garde (lib/bank-guard.js). Sauté si Claude Code n'est pas installé.
'use strict';
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const [repo, scratch] = require('./env').args;
const base = fs.mkdtempSync(path.join(scratch, 'money-claude-'));
Object.assign(process.env, { CORTEX_DATA_DIR: path.join(base, 'data'), CORTEX_CLAUDE_DIR: path.join(base, 'claude'), CORTEX_TRICOUNT_API: 'http://127.0.0.1:9' });
const sessions = require(repo + '/lib/ai-sessions');
const { isBankSite } = require(repo + '/lib/bank-sites');
const { refusal } = require(repo + '/lib/bank-guard');
const web = require(repo + '/lib/web-sites');
const ac = require(repo + '/lib/ai-claude');

// ---------- les sites de banques ----------
for (const u of ['https://www.labanquepostale.fr/particulier', 'boursobank.com', 'https://clients.boursobank.com/connexion', 'https://mabanque.bnpparibas/fr', 'https://www.credit-agricole.fr', 'https://app.revolut.com', 'https://banque-exemple.fr', 'https://ma.banque.exemple.fr', 'https://www.google.com/url?q=https%3A%2F%2Fwww.lcl.fr%2F', 'HTTPS://WWW.LCL.FR.', 'https://user@lcl.fr/']) assert(isBankSite(u), u);
for (const u of ['https://www.lemonde.fr/banque/', 'https://fr.wikipedia.org/wiki/Banque', 'https://www.banque-france.fr', 'https://sncf-connect.com', 'https://bankside.example.org', 'https://embankment.example.com', '', 'about:blank']) assert(!isBankSite(u), u);
assert.deepStrictEqual(web.saveWeb(fs.mkdtempSync(path.join(base, 'web-')), { enabled: true, sites: ['wikipedia.org', 'boursobank.com', 'https://www.lcl.fr/x'] }).sites, ['wikipedia.org'], 'jamais un site de confiance');
assert(!/lcl/.test(web.fetchRules(['lcl.fr', 'wikipedia.org']).join()));
assert.match(refusal('{"tool_input":{"url":"https://www.lcl.fr"}}'), /jamais le site d'une banque/);
assert.strictEqual(refusal('{"tool_input":{"url":"https://exemple.fr"}}'), null);
assert(refusal('pas du json') && refusal('{}') && refusal('null'), 'illisible : refusé');
// ---------- les fichiers de sessions ----------
{
  const dir = path.join(base, 's');
  const id = '0f9d2c1a-1111-4222-8333-444455556666';
  fs.mkdirSync(path.join(dir, 'projects', 'p', id), { recursive: true });
  for (const f of [id, 'autre-session']) fs.writeFileSync(path.join(dir, 'projects', 'p', f + '.jsonl'), 'x');
  sessions.mark(dir, id);
  sessions.mark(dir, '../../p');
  sessions.sweep(dir); // Cortex relancé
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'projects', 'p')), ['autre-session.jsonl']);
  assert(!fs.existsSync(path.join(dir, 'cortex-forget.json')));
  assert.strictEqual(sessions.forget(dir, '../p'), false);
}
const claude = ac.findClaude();
if (!claude) { console.log('assistant money claude OK (Claude Code absent de ce PC : le reste est sauté)'); process.exit(0); }

const asked = [];
let plan = [];
const api = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => { b += c; });
  req.on('end', () => {
    let j = {};
    try { j = JSON.parse(b); } catch { /* pas du JSON */ }
    if (!req.url.startsWith('/v1/messages') || req.url.includes('count_tokens')) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"input_tokens":10}'); }
    const main = j.stream && /Cortex|GARDE/.test(JSON.stringify(j.system || ''));
    if (main) asked.push(j);
    const last = j.messages?.at(-1)?.content;
    const back = Array.isArray(last) && last.some((c) => c.type === 'tool_result');
    const c = main && !back && plan.length ? plan[0] : { text: back ? 'Réponse : 12,34 €.' : 'ok' };
    if (!j.stream) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })); }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const w = (type, d) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
    w('message_start', { message: { id: 'msg_' + asked.length + Date.now(), type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } });
    w('content_block_start', { index: 0, content_block: c.name ? { type: 'tool_use', id: 'toolu_' + Date.now(), name: c.name, input: {} } : { type: 'text', text: '' } });
    w('content_block_delta', { index: 0, delta: c.name ? { type: 'input_json_delta', partial_json: JSON.stringify(c.input) } : { type: 'text_delta', text: c.text } });
    w('content_block_stop', { index: 0 });
    w('message_delta', { delta: { stop_reason: c.name ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } });
    w('message_stop', {});
    res.end();
  });
});
const files = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(path.join(dir, f.name)) : [path.join(dir, f.name)])) : []);

(async () => {
  await new Promise((ok) => api.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${api.address().port}`;
  // ---------- la garde du navigateur, par le vrai Claude Code : un outil Read la remplace, « url » compris ----------
  const settings = JSON.parse(ac.guardSettings('Read'));
  assert.strictEqual(JSON.parse(ac.guardSettings()).hooks.PreToolUse[0].matcher, 'mcp__claude-in-chrome__navigate');
  const note = path.join(base, 'libre.txt');
  fs.writeFileSync(note, 'TEXTE-LIBRE');
  const guard = async () => {
    asked.length = 0;
    plan = [{ name: 'Read', input: { file_path: note } }]; // pas d'« url » : illisible, donc refusé
    const env = { ...process.env, CLAUDE_CONFIG_DIR: path.join(base, 'cfg'), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', ANTHROPIC_API_KEY: 'sk-ant-essai', ANTHROPIC_BASE_URL: url };
    await new Promise((ok) => {
      const c = spawn(claude, ['-p', '--system-prompt', 'GARDE', '--setting-sources', '', '--permission-mode', 'dontAsk', '--allowedTools', 'Read', '--settings', JSON.stringify(settings)], { cwd: base, env, stdio: ['pipe', 'ignore', 'ignore'] });
      const t = setTimeout(() => c.kill(), 40000);
      c.on('close', () => { clearTimeout(t); ok(); });
      c.stdin.end('lis');
    });
    return JSON.stringify(asked.at(-1)?.messages || '');
  };
  const refused = await guard();
  assert.match(refused, /Adresse illisible : navigation refusée/, 'la garde est appelée avant l\'outil, et le modèle lit pourquoi');
  assert(!refused.includes('TEXTE-LIBRE'));

  // ---------- une vraie conversation ----------
  process.env.ANTHROPIC_BASE_URL = url;
  const { MesDepenses } = require(repo + '/lib/mes-depenses');
  const { dataDir } = require(repo + '/lib/items');
  const { fakeApp, WRITE } = require('./fakes/mes-depenses');
  const app = await fakeApp();
  const vaultDir = path.join(base, 'notes');
  fs.mkdirSync(vaultDir, { recursive: true });
  app.db.expenses = [{ id: 'e1', desc: 'Musique Lunor', amount: 12.34, category: 'Abonnements', date: '2026-03-04', note: '', myShare: null, sharedWith: '', eventId: null, hasPhoto: false, bankDate: null }];
  await new MesDepenses({ dir: dataDir(vaultDir) }).connect({ url: app.url, key: WRITE });
  const srv = await require(repo + '/server').startServer({ vaultDir, port: 0, log: () => {} });
  srv.moneyAnswer.set(true);
  const vault = srv.vault;
  // la route choisit le moteur selon la connexion du compte ; ici le moteur est appelé comme elle le fait
  process.env.CLAUDE_CODE_OAUTH_TOKEN = 'faux-jeton-d-essai'; // le compte, sans vraie connexion
  const m = srv.moneyAnswer;
  const left = () => files(path.join(base, 'claude')).filter((f) => { try { return /12,34|Lunor/i.test(fs.readFileSync(f, 'utf8')); } catch { return false; } });
  const turn = async (text, history = '') => {
    asked.length = 0;
    const events = [];
    const way = m.begin('cclaude001', text, { web: true });
    await ac.ask({ vault, chatId: 'cclaude001', text, context: {}, emit: (e) => events.push(e), model: 'claude-sonnet-5-6', effort: 'low', web: way.closed ? null : { enabled: true, sites: ['wikipedia.org'] }, browse: !way.closed, onMoney: () => m.shutWeb('cclaude001'), hidden: m.touched('cclaude001'), history });
    m.end('cclaude001');
    const before = left().length;
    if (m.touched('cclaude001')) ac.forgetSession('cclaude001');
    return { events, way, before };
  };
  // la question ne dit pas « argent » : partie avec le web, recommencée sans lui dès que l'outil est demandé
  plan = [{ name: 'mcp__cortex__read_my_money', input: { about: 'find', query: 'lunor' } }];
  const one = await turn('Lunor, c\'était quand la dernière fois ?');
  assert.strictEqual(one.way.web, true);
  const bad = one.events.find((e) => e.type === 'error');
  assert(!bad, JSON.stringify(bad));
  assert.match(one.events.filter((e) => e.type === 'text').map((e) => e.delta).join(''), /12,34/);
  const src = one.events.find((e) => e.type === 'sources');
  assert.deepStrictEqual(src.items.at(-1).go, { tab: 'spend', q: 'lunor' });
  const names = (j) => (j.tools || []).map((t) => t.name);
  assert(names(asked[0]).includes('WebSearch'));
  assert(!names(asked.at(-1)).some((n) => /^Web/.test(n)), 'plus de web dans la réponse qui lit l\'argent');
  assert.match(JSON.stringify(asked.at(-1).messages), /contenu_tiers/);
  // rien dans les fichiers de Claude Code, qui y étaient bien avant d'être effacés
  assert(one.before > 0);
  assert.deepStrictEqual(left(), []);
  assert(!fs.existsSync(path.join(base, 'claude', 'cortex-forget.json')));
  // la suite : l'échange redonné par Cortex, web toujours fermé
  plan = [];
  const two = await turn('et le mois d\'avant ?', 'ÉCHANGE-D-AVANT');
  assert.strictEqual(two.way.closed, true);
  assert.match(JSON.stringify(asked.at(-1).messages), /ÉCHANGE-D-AVANT/);
  assert.deepStrictEqual(left(), []);
  srv.close();
  app.server.close();
  api.close();
  console.log('assistant money claude OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
