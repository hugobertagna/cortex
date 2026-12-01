// The assistant gets the profile in its system prompt and proposes a fact; nothing is written until accepted.
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const [repo, scratch] = require('./env').args;
const { Vault } = require(repo + '/lib/vault');
const { Profile } = require(repo + '/lib/profile');

const requests = [];
const sse = (res, events) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const [type, data] of events) res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  res.end();
};
const msg = { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } };
const srv = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    requests.push(JSON.parse(b));
    if (requests.length % 2 === 1) {
      sse(res, [
        ['message_start', { message: msg }],
        ['content_block_start', { index: 0, content_block: { type: 'tool_use', id: 'toolu_p', name: 'propose_profile_update', input: {} } }],
        ['content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: '{"section":"Objectifs","fact":"Veut passer l\'OSCP en 2027","reason":"dit dans la conversation"}' } }],
        ['content_block_stop', { index: 0 }],
        ['message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 5 } }],
        ['message_stop', {}],
      ]);
    } else {
      sse(res, [
        ['message_start', { message: msg }],
        ['content_block_start', { index: 0, content_block: { type: 'text', text: '' } }],
        ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: "J'ai proposé d'ajouter ton objectif OSCP à ton profil." } }],
        ['content_block_stop', { index: 0 }],
        ['message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } }],
        ['message_stop', {}],
      ]);
    }
  });
});
srv.listen(0, '127.0.0.1', async () => {
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${srv.address().port}`;
  process.env.ANTHROPIC_API_KEY = 'test-not-a-real-key';
  const ai = require(repo + '/lib/ai');
  const root = fs.mkdtempSync(path.join(scratch, 'ap-'));
  const vault = new Vault(root).scan();
  const profile = new Profile(vault);
  profile.addFact('Compétences', 'Pentest web');
  let broadcasts = 0;
  vault.profileSuggest = (a) => { const r = profile.suggest(a); broadcasts++; return r; }; // as server.js does
  const events = [];
  await ai.ask({ vault, chatId: 'p1', text: "Je veux passer l'OSCP l'an prochain, par où commencer ?", emit: (e) => events.push(e), profile: profile.promptText() });
  const sys = requests[0].system;
  assert.ok(Array.isArray(sys) && sys.length === 2, 'fixed instructions + profile block');
  assert.match(sys[0].text, /propose_profile_update/);
  assert.match(sys[1].text, /<profil_utilisateur note="Moi">[\s\S]*Pentest web/);
  assert.ok(requests[0].tools.some((t) => t.name === 'propose_profile_update'));
  assert.strictEqual(profile.suggestions.length, 1);
  assert.strictEqual(profile.suggestions[0].section, 'Objectifs');
  assert.strictEqual(broadcasts, 1);
  assert.ok(!/OSCP/.test(profile.note().content), 'nothing written before the user accepts');
  assert.ok(events.some((e) => e.type === 'tool' && e.icon === 'profile'));
  const toolResult = requests[1].messages.at(-1).content[0];
  assert.match(toolResult.content, /proposé/);
  // without a profile: system stays the plain string (cache-friendly), the tool still exists
  requests.length = 0;
  await ai.ask({ vault, chatId: 'p2', text: 'x', emit: () => {}, profile: null });
  assert.strictEqual(typeof requests[0].system, 'string');
  assert.match(requests[1].messages.at(-1).content[0].content, /déjà proposé/);
  console.log('assistant + profile OK');
  srv.close();
});
