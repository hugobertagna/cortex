// Captures what lib/ai.js sends to the API for each model choice (fake local API, no real key).
const http = require('http');
const assert = require('assert');
const [repo] = require('./env').args;
const seen = [];
const srv = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const j = JSON.parse(b);
    seen.push({ model: j.model, effort: j.output_config?.effort, fallbacks: j.fallbacks ?? null, beta: req.headers['anthropic-beta'] || null });
    res.writeHead(401, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'fake' } }));
  });
});
srv.listen(0, '127.0.0.1', async () => {
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${srv.address().port}`;
  process.env.ANTHROPIC_API_KEY = 'test-not-a-real-key';
  const ai = require(repo + '/lib/ai');
  const vault = { stats: () => ({}), notes: new Map() };
  for (const [model, effort] of [['claude-opus-5-5', 'medium'], ['claude-haiku-5-5', 'low'], ['claude-fable-5-2', 'xhigh'], ['nope', 'bogus']]) {
    const evs = [];
    await ai.ask({ vault, chatId: 'x' + model, text: 'hi', emit: (e) => evs.push(e.type + (e.code ? ':' + e.code : '')), model, effort });
  }
  const F = 'server-side-fallback-2026-07-01';
  assert.deepStrictEqual(seen, [
    { model: 'claude-opus-5-5', effort: 'medium', fallbacks: 'default', beta: F },
    { model: 'claude-haiku-5-5', effort: 'low', fallbacks: null, beta: null }, // no fallback for Haiku
    { model: 'claude-fable-5-2', effort: 'xhigh', fallbacks: 'default', beta: F },
    { model: 'claude-opus-5-5', effort: 'medium', fallbacks: 'default', beta: F }, // unknown model / effort: defaults
  ]);
  srv.close();
  console.log('assistant model + effort OK');
});
